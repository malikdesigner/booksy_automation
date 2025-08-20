// server.js - Main booking orchestrator backend
const express = require('express');
const cors = require('cors');
const { v4: uuidv4 } = require('uuid');
const axios = require('axios');
const { Pool } = require('pg');
require('dotenv').config();

const app = express();
const PORT = process.env.PORT || 3000;

// Middleware
app.use(cors());
app.use(express.json());

// Database connection
const pool = new Pool({
  connectionString: process.env.DATABASE_URL,
});

// Initialize database tables
async function initializeDatabase() {
  try {
    await pool.query(`
      CREATE TABLE IF NOT EXISTS booking_logs (
        id SERIAL PRIMARY KEY,
        order_id UUID UNIQUE NOT NULL,
        timestamp TIMESTAMP DEFAULT CURRENT_TIMESTAMP,
        customer_id VARCHAR(255),
        staff_id VARCHAR(255),
        booking_method VARCHAR(50) CHECK (booking_method IN ('API', 'AUTOMATION')),
        status VARCHAR(50) CHECK (status IN ('SUCCESS', 'FAILED', 'PENDING')),
        error_message TEXT,
        slot_time_requested TIMESTAMP,
        slot_time_booked TIMESTAMP,
        shop_id VARCHAR(255),
        service_name VARCHAR(255),
        customer_name VARCHAR(255),
        customer_phone VARCHAR(20)
      )
    `);
    
    await pool.query(`
      CREATE TABLE IF NOT EXISTS shop_settings (
        id SERIAL PRIMARY KEY,
        shop_id VARCHAR(255) UNIQUE NOT NULL,
        shop_name VARCHAR(255),
        booksy_api_key VARCHAR(500),
        booksy_business_id VARCHAR(255),
        automation_enabled BOOLEAN DEFAULT true,
        created_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP,
        updated_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP
      )
    `);

    console.log('Database tables initialized successfully');
  } catch (error) {
    console.error('Database initialization error:', error);
  }
}

// Booksy API Service
class BooksyService {
  constructor(apiKey, businessId) {
    this.apiKey = apiKey;
    this.businessId = businessId;
    this.baseURL = 'https://us.booksy.com/api/v2';
  }

  async getAvailableSlots(staffId, serviceId, date) {
    try {
      const response = await axios.get(
        `${this.baseURL}/availability/slots`,
        {
          headers: {
            'X-Api-Key': this.apiKey,
            'Content-Type': 'application/json'
          },
          params: {
            business_id: this.businessId,
            staff_id: staffId,
            service_id: serviceId,
            date: date
          }
        }
      );
      return response.data;
    } catch (error) {
      console.error('Error fetching available slots:', error.response?.data || error.message);
      return null;
    }
  }

  async createBooking(bookingData) {
    try {
      const response = await axios.post(
        `${this.baseURL}/appointments`,
        bookingData,
        {
          headers: {
            'X-Api-Key': this.apiKey,
            'Content-Type': 'application/json'
          }
        }
      );
      return response.data;
    } catch (error) {
      console.error('Error creating booking via API:', error.response?.data || error.message);
      return null;
    }
  }
}

// Automation Service Client
class AutomationService {
  constructor(serviceUrl = 'http://localhost:3001') {
    this.serviceUrl = serviceUrl;
  }

  async triggerBooking(bookingData) {
    try {
      const response = await axios.post(`${this.serviceUrl}/automate-booking`, bookingData, {
        timeout: 60000 // 60 seconds timeout
      });
      return response.data;
    } catch (error) {
      console.error('Automation service error:', error.message);
      return {
        success: false,
        error: error.message
      };
    }
  }
}

// Booking Controller
class BookingController {
  constructor() {
    this.automationService = new AutomationService();
  }

  async processBooking(req, res) {
    const orderId = uuidv4();
    const {
      shopId,
      customerId,
      customerName,
      customerPhone,
      staffId,
      serviceId,
      serviceName,
      requestedSlot,
      forceAutomation = false
    } = req.body;

    try {
      // Log initial booking attempt
      await this.logBookingAttempt({
        orderId,
        customerId,
        staffId,
        status: 'PENDING',
        slotTimeRequested: requestedSlot,
        shopId,
        serviceName,
        customerName,
        customerPhone
      });

      // Get shop settings
      const shopSettings = await this.getShopSettings(shopId);
      if (!shopSettings) {
        throw new Error('Shop not found or not configured');
      }

      let bookingResult = null;
      let bookingMethod = 'API';

      // Try Booksy API first (unless forced automation)
      if (!forceAutomation && shopSettings.booksy_api_key) {
        const booksyService = new BooksyService(
          shopSettings.booksy_api_key,
          shopSettings.booksy_business_id
        );

        bookingResult = await booksyService.createBooking({
          business_id: shopSettings.booksy_business_id,
          staff_id: staffId,
          service_id: serviceId,
          start_time: requestedSlot,
          customer: {
            name: customerName,
            phone: customerPhone,
            email: req.body.customerEmail || ''
          }
        });
      }

      // If API failed or automation forced, use browser automation
      if (!bookingResult || !bookingResult.success) {
        bookingMethod = 'AUTOMATION';
        
        if (!shopSettings.automation_enabled) {
          throw new Error('Automation is disabled for this shop');
        }

        bookingResult = await this.automationService.triggerBooking({
          shopId,
          staffId,
          serviceId,
          serviceName,
          requestedSlot,
          customerName,
          customerPhone,
          customerEmail: req.body.customerEmail || ''
        });
      }

      // Update booking log with final result
      await this.updateBookingLog(orderId, {
        bookingMethod,
        status: bookingResult?.success ? 'SUCCESS' : 'FAILED',
        errorMessage: bookingResult?.error || null,
        slotTimeBooked: bookingResult?.bookedSlot || null
      });

      res.json({
        success: bookingResult?.success || false,
        orderId,
        bookingMethod,
        message: bookingResult?.success 
          ? 'Booking completed successfully' 
          : `Booking failed: ${bookingResult?.error}`,
        bookedSlot: bookingResult?.bookedSlot,
        bookingId: bookingResult?.bookingId
      });

    } catch (error) {
      console.error('Booking processing error:', error);
      
      await this.updateBookingLog(orderId, {
        status: 'FAILED',
        errorMessage: error.message
      });

      res.status(500).json({
        success: false,
        orderId,
        error: error.message
      });
    }
  }

  async logBookingAttempt(data) {
    try {
      await pool.query(
        `INSERT INTO booking_logs 
         (order_id, customer_id, staff_id, status, slot_time_requested, 
          shop_id, service_name, customer_name, customer_phone) 
         VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9)`,
        [
          data.orderId, data.customerId, data.staffId, data.status,
          data.slotTimeRequested, data.shopId, data.serviceName,
          data.customerName, data.customerPhone
        ]
      );
    } catch (error) {
      console.error('Error logging booking attempt:', error);
    }
  }

  async updateBookingLog(orderId, updates) {
    try {
      const setClauses = [];
      const values = [];
      let paramCount = 1;

      if (updates.bookingMethod) {
        setClauses.push(`booking_method = $${paramCount++}`);
        values.push(updates.bookingMethod);
      }
      if (updates.status) {
        setClauses.push(`status = $${paramCount++}`);
        values.push(updates.status);
      }
      if (updates.errorMessage !== undefined) {
        setClauses.push(`error_message = $${paramCount++}`);
        values.push(updates.errorMessage);
      }
      if (updates.slotTimeBooked) {
        setClauses.push(`slot_time_booked = $${paramCount++}`);
        values.push(updates.slotTimeBooked);
      }

      if (setClauses.length > 0) {
        values.push(orderId);
        await pool.query(
          `UPDATE booking_logs SET ${setClauses.join(', ')} WHERE order_id = $${paramCount}`,
          values
        );
      }
    } catch (error) {
      console.error('Error updating booking log:', error);
    }
  }

  async getShopSettings(shopId) {
    try {
      const result = await pool.query(
        'SELECT * FROM shop_settings WHERE shop_id = $1',
        [shopId]
      );
      return result.rows[0] || null;
    } catch (error) {
      console.error('Error fetching shop settings:', error);
      return null;
    }
  }

  async getBookingLogs(req, res) {
    try {
      const { 
        shopId, 
        status, 
        method, 
        startDate, 
        endDate, 
        limit = 100, 
        offset = 0 
      } = req.query;

      let query = 'SELECT * FROM booking_logs WHERE 1=1';
      const values = [];
      let paramCount = 1;

      if (shopId) {
        query += ` AND shop_id = $${paramCount++}`;
        values.push(shopId);
      }
      if (status) {
        query += ` AND status = $${paramCount++}`;
        values.push(status);
      }
      if (method) {
        query += ` AND booking_method = $${paramCount++}`;
        values.push(method);
      }
      if (startDate) {
        query += ` AND timestamp >= $${paramCount++}`;
        values.push(startDate);
      }
      if (endDate) {
        query += ` AND timestamp <= $${paramCount++}`;
        values.push(endDate);
      }

      query += ` ORDER BY timestamp DESC LIMIT $${paramCount++} OFFSET $${paramCount}`;
      values.push(limit, offset);

      const result = await pool.query(query, values);
      
      res.json({
        success: true,
        data: result.rows,
        total: result.rows.length
      });
    } catch (error) {
      console.error('Error fetching booking logs:', error);
      res.status(500).json({
        success: false,
        error: error.message
      });
    }
  }
}

// Routes
const bookingController = new BookingController();

app.post('/api/book', (req, res) => bookingController.processBooking(req, res));
app.get('/api/logs', (req, res) => bookingController.getBookingLogs(req, res));

// Shop management routes
app.post('/api/shop/settings', async (req, res) => {
  try {
    const { shopId, shopName, booksyApiKey, booksyBusinessId, automationEnabled } = req.body;
    
    await pool.query(
      `INSERT INTO shop_settings (shop_id, shop_name, booksy_api_key, booksy_business_id, automation_enabled)
       VALUES ($1, $2, $3, $4, $5)
       ON CONFLICT (shop_id) DO UPDATE SET
       shop_name = $2, booksy_api_key = $3, booksy_business_id = $4, 
       automation_enabled = $5, updated_at = CURRENT_TIMESTAMP`,
      [shopId, shopName, booksyApiKey, booksyBusinessId, automationEnabled]
    );

    res.json({ success: true, message: 'Shop settings saved successfully' });
  } catch (error) {
    console.error('Error saving shop settings:', error);
    res.status(500).json({ success: false, error: error.message });
  }
});

app.get('/api/shop/:shopId/settings', async (req, res) => {
  try {
    const { shopId } = req.params;
    const result = await pool.query('SELECT * FROM shop_settings WHERE shop_id = $1', [shopId]);
    
    if (result.rows.length === 0) {
      return res.status(404).json({ success: false, error: 'Shop not found' });
    }

    res.json({ success: true, data: result.rows[0] });
  } catch (error) {
    console.error('Error fetching shop settings:', error);
    res.status(500).json({ success: false, error: error.message });
  }
});

// Health check
app.get('/health', (req, res) => {
  res.json({ 
    status: 'healthy', 
    timestamp: new Date().toISOString(),
    service: 'booking-orchestrator'
  });
});

// Start server
initializeDatabase().then(() => {
  app.listen(PORT, () => {
    console.log(`Booking Orchestrator running on port ${PORT}`);
  });
});

module.exports = app;