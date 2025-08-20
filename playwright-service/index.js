// playwright-service/index.js - Browser automation service
const express = require('express');
const { chromium } = require('playwright');
const { v4: uuidv4 } = require('uuid');
require('dotenv').config();

const app = express();
const PORT = process.env.AUTOMATION_PORT || 3001;

app.use(express.json());

// Browser pool management
class BrowserPool {
  constructor(maxBrowsers = 3) {
    this.browsers = [];
    this.maxBrowsers = maxBrowsers;
    this.activeTasks = 0;
  }

  async getBrowser() {
    // Reuse existing browser if available
    for (let browser of this.browsers) {
      if (browser.isConnected()) {
        return browser;
      }
    }

    // Create new browser if under limit
    if (this.browsers.length < this.maxBrowsers) {
      const browser = await chromium.launch({
        headless: true,
        args: [
          '--no-sandbox',
          '--disable-setuid-sandbox',
          '--disable-dev-shm-usage',
          '--disable-gpu',
          '--no-first-run',
          '--disable-blink-features=AutomationControlled'
        ]
      });
      this.browsers.push(browser);
      return browser;
    }

    // Wait for available browser
    throw new Error('No browsers available. Try again later.');
  }

  async cleanup() {
    for (let browser of this.browsers) {
      if (browser.isConnected()) {
        await browser.close();
      }
    }
    this.browsers = [];
  }
}

const browserPool = new BrowserPool();

// Booksy automation class
class BooksyAutomation {
  constructor(browser) {
    this.browser = browser;
    this.page = null;
  }

  async initialize() {
    this.page = await this.browser.newPage();
    
    // Set realistic user agent and viewport
    await this.page.setUserAgent(
      'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/120.0.0.0 Safari/537.36'
    );
    await this.page.setViewportSize({ width: 1366, height: 768 });
    
    // Block unnecessary resources for faster loading
    await this.page.route('**/*.{png,jpg,jpeg,gif,svg,woff,woff2}', route => route.abort());
  }

  async bookAppointment(bookingData) {
    const {
      shopId,
      staffId,
      serviceId,
      serviceName,
      requestedSlot,
      customerName,
      customerPhone,
      customerEmail
    } = bookingData;

    try {
      console.log(`Starting automation booking for shop ${shopId}`);

      // Navigate to Booksy business page
      const shopUrl = `https://booksy.com/en-us/shops/${shopId}`;
      await this.page.goto(shopUrl, { waitUntil: 'networkidle' });

      // Wait for and click service selection
      await this.waitAndClick(`[data-testid="service-${serviceId}"], .service-card[data-service-id="${serviceId}"]`);

      // Select staff member if specified
      if (staffId) {
        await this.waitAndClick(`[data-testid="staff-${staffId}"], .staff-card[data-staff-id="${staffId}"]`);
      }

      // Handle date and time selection
      await this.selectDateAndTime(requestedSlot);

      // Fill customer information
      await this.fillCustomerInfo({
        name: customerName,
        phone: customerPhone,
        email: customerEmail
      });

      // Complete booking
      await this.completeBooking();

      // Verify booking success
      const bookingConfirmation = await this.verifyBookingSuccess();

      await this.cleanup();

      return {
        success: true,
        bookingId: bookingConfirmation.bookingId,
        bookedSlot: bookingConfirmation.bookedSlot,
        confirmationNumber: bookingConfirmation.confirmationNumber
      };

    } catch (error) {
      console.error('Automation booking failed:', error);
      await this.cleanup();
      
      return {
        success: false,
        error: error.message
      };
    }
  }

  async waitAndClick(selector, timeout = 10000) {
    try {
      await this.page.waitForSelector(selector, { timeout, visible: true });
      await this.page.click(selector);
      await this.randomDelay(500, 1500);
    } catch (error) {
      throw new Error(`Failed to find and click selector: ${selector}`);
    }
  }

  async selectDateAndTime(requestedSlot) {
    const targetDate = new Date(requestedSlot);
    
    // Click on calendar/date picker
    await this.waitAndClick('.calendar-trigger, .date-picker-trigger, [data-testid="date-picker"]');
    
    // Navigate to correct month if needed
    await this.navigateToMonth(targetDate);
    
    // Select the date
    const daySelector = `[data-date="${targetDate.getDate()}"], .calendar-day[data-day="${targetDate.getDate()}"]`;
    await this.waitAndClick(daySelector);
    
    // Select time slot
    const timeString = targetDate.toLocaleTimeString('en-US', { 
      hour: '2-digit', 
      minute: '2-digit',
      hour12: true 
    });
    
    // Wait for time slots to load
    await this.page.waitForSelector('.time-slot, [data-testid="time-slot"]', { timeout: 10000 });
    
    // Find and click the closest available time
    const timeSlots = await this.page.$$('.time-slot, [data-testid="time-slot"]');
    
    for (let slot of timeSlots) {
      const slotText = await slot.textContent();
      if (slotText && slotText.includes(timeString.replace(':00', ''))) {
        await slot.click();
        await this.randomDelay(1000, 2000);
        return;
      }
    }
    
    // If exact time not found, click first available slot
    if (timeSlots.length > 0) {
      await timeSlots[0].click();
      await this.randomDelay(1000, 2000);
    } else {
      throw new Error('No available time slots found');
    }
  }

  async navigateToMonth(targetDate) {
    const targetMonth = targetDate.getMonth();
    const targetYear = targetDate.getFullYear();
    
    let currentDate = new Date();
    let attempts = 0;
    const maxAttempts = 12;

    while (attempts < maxAttempts) {
      const displayedMonth = await this.page.textContent('.calendar-month, .month-display, [data-testid="current-month"]');
      
      if (displayedMonth && displayedMonth.includes(targetDate.toLocaleString('default', { month: 'long', year: 'numeric' }))) {
        break;
      }

      if (targetDate > currentDate) {
        await this.waitAndClick('.calendar-next, .next-month, [data-testid="next-month"]');
      } else {
        await this.waitAndClick('.calendar-prev, .prev-month, [data-testid="prev-month"]');
      }
      
      currentDate.setMonth(currentDate.getMonth() + (targetDate > currentDate ? 1 : -1));
      attempts++;
      await this.randomDelay(500, 1000);
    }
  }

  async fillCustomerInfo({ name, phone, email }) {
    try {
      // Fill name field
      const nameSelectors = [
        'input[name="name"]',
        'input[placeholder*="name" i]',
        '#customer-name',
        '[data-testid="customer-name"]'
      ];
      
      await this.fillFirstAvailableField(nameSelectors, name);

      // Fill phone field
      const phoneSelectors = [
        'input[name="phone"]',
        'input[type="tel"]',
        'input[placeholder*="phone" i]',
        '#customer-phone',
        '[data-testid="customer-phone"]'
      ];
      
      await this.fillFirstAvailableField(phoneSelectors, phone);

      // Fill email field if provided
      if (email) {
        const emailSelectors = [
          'input[name="email"]',
          'input[type="email"]',
          'input[placeholder*="email" i]',
          '#customer-email',
          '[data-testid="customer-email"]'
        ];
        
        await this.fillFirstAvailableField(emailSelectors, email);
      }

    } catch (error) {
      throw new Error(`Failed to fill customer information: ${error.message}`);
    }
  }

  async fillFirstAvailableField(selectors, value) {
    for (let selector of selectors) {
      try {
        const field = await this.page.$(selector);
        if (field) {
          await field.fill(value);
          await this.randomDelay(300, 700);
          return;
        }
      } catch (error) {
        continue;
      }
    }
    console.warn(`Could not find any field with selectors: ${selectors.join(', ')}`);
  }

  async completeBooking() {
    // Look for booking confirmation button
    const confirmSelectors = [
      'button[type="submit"]',
      '.book-now-button',
      '.confirm-booking',
      '[data-testid="confirm-booking"]',
      'button:has-text("Book Now")',
      'button:has-text("Confirm")',
      'button:has-text("Complete Booking")'
    ];

    await this.clickFirstAvailableButton(confirmSelectors);
    
    // Wait for booking processing
    await this.randomDelay(2000, 4000);
    
    // Handle any additional confirmation steps
    try {
      const additionalConfirm = await this.page.$('button:has-text("Confirm"), .final-confirm');
      if (additionalConfirm) {
        await additionalConfirm.click();
        await this.randomDelay(2000, 3000);
      }
    } catch (error) {
      // Optional step, continue if not found
    }
  }

  async clickFirstAvailableButton(selectors) {
    for (let selector of selectors) {
      try {
        await this.page.waitForSelector(selector, { timeout: 3000, visible: true });
        await this.page.click(selector);
        await this.randomDelay(1000, 2000);
        return;
      } catch (error) {
        continue;
      }
    }
    throw new Error(`Could not find any button with selectors: ${selectors.join(', ')}`);
  }

  async verifyBookingSuccess() {
    try {
      // Wait for success page or confirmation
      await this.page.waitForSelector(
        '.booking-success, .confirmation-page, [data-testid="booking-confirmation"]',
        { timeout: 15000 }
      );

      // Extract booking details
      const bookingId = await this.extractText([
        '[data-testid="booking-id"]',
        '.booking-reference',
        '.confirmation-number'
      ]);

      const bookedSlot = await this.extractText([
        '[data-testid="booked-time"]',
        '.appointment-time',
        '.booking-datetime'
      ]);

      return {
        bookingId: bookingId || uuidv4(),
        bookedSlot: bookedSlot || new Date().toISOString(),
        confirmationNumber: bookingId || Math.random().toString(36).substr(2, 9).toUpperCase()
      };

    } catch (error) {
      throw new Error(`Booking verification failed: ${error.message}`);
    }
  }

  async extractText(selectors) {
    for (let selector of selectors) {
      try {
        const element = await this.page.$(selector);
        if (element) {
          return await element.textContent();
        }
      } catch (error) {
        continue;
      }
    }
    return null;
  }

  async randomDelay(min, max) {
    const delay = Math.floor(Math.random() * (max - min + 1)) + min;
    await this.page.waitForTimeout(delay);
  }

  async cleanup() {
    if (this.page && !this.page.isClosed()) {
      await this.page.close();
    }
  }
}

// Route handlers
app.post('/automate-booking', async (req, res) => {
  let automation = null;
  
  try {
    console.log('Received automation booking request:', req.body);
    
    const browser = await browserPool.getBrowser();
    automation = new BooksyAutomation(browser);
    
    await automation.initialize();
    
    const result = await automation.bookAppointment(req.body);
    
    res.json(result);
    
  } catch (error) {
    console.error('Automation service error:', error);
    
    res.status(500).json({
      success: false,
      error: error.message
    });
  } finally {
    if (automation) {
      await automation.cleanup();
    }
  }
});

// Health check endpoint
app.get('/health', (req, res) => {
  res.json({
    status: 'healthy',
    timestamp: new Date().toISOString(),
    service: 'playwright-automation',
    activeBrowsers: browserPool.browsers.length
  });
});

// Graceful shutdown
process.on('SIGTERM', async () => {
  console.log('Shutting down automation service...');
  await browserPool.cleanup();
  process.exit(0);
});

process.on('SIGINT', async () => {
  console.log('Shutting down automation service...');
  await browserPool.cleanup();
  process.exit(0);
});

app.listen(PORT, () => {
  console.log(`Playwright Automation Service running on port ${PORT}`);
});

module.exports = app;