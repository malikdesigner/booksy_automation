// dashboard/src/App.js - Admin Dashboard React Frontend
import React, { useState, useEffect } from 'react';
import './App.css';

const API_BASE_URL = process.env.REACT_APP_API_URL || 'http://localhost:3000';

// Main Dashboard Component
function App() {
  const [activeTab, setActiveTab] = useState('logs');
  const [bookingLogs, setBookingLogs] = useState([]);
  const [loading, setLoading] = useState(false);
  const [filters, setFilters] = useState({
    shopId: '',
    status: '',
    method: '',
    startDate: '',
    endDate: ''
  });
  const [shopSettings, setShopSettings] = useState({
    shopId: '',
    shopName: '',
    booksyApiKey: '',
    booksyBusinessId: '',
    automationEnabled: true
  });

  // Fetch booking logs
  const fetchBookingLogs = async () => {
    setLoading(true);
    try {
      const queryParams = new URLSearchParams();
      Object.keys(filters).forEach(key => {
        if (filters[key]) {
          queryParams.append(key, filters[key]);
        }
      });

      const response = await fetch(`${API_BASE_URL}/api/logs?${queryParams}`);
      const data = await response.json();
      
      if (data.success) {
        setBookingLogs(data.data);
      }
    } catch (error) {
      console.error('Error fetching booking logs:', error);
    } finally {
      setLoading(false);
    }
  };

  // Save shop settings
  const saveShopSettings = async (e) => {
    e.preventDefault();
    setLoading(true);
    
    try {
      const response = await fetch(`${API_BASE_URL}/api/shop/settings`, {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
        },
        body: JSON.stringify(shopSettings)
      });
      
      const data = await response.json();
      
      if (data.success) {
        alert('Shop settings saved successfully!');
      } else {
        alert('Error saving shop settings: ' + data.error);
      }
    } catch (error) {
      console.error('Error saving shop settings:', error);
      alert('Error saving shop settings');
    } finally {
      setLoading(false);
    }
  };

  // Export logs to CSV
  const exportToCSV = () => {
    const headers = [
      'Order ID', 'Timestamp', 'Customer Name', 'Phone', 'Staff ID', 
      'Service', 'Method', 'Status', 'Requested Slot', 'Booked Slot', 'Error'
    ];
    
    const csvData = bookingLogs.map(log => [
      log.order_id,
      new Date(log.timestamp).toLocaleString(),
      log.customer_name || '',
      log.customer_phone || '',
      log.staff_id || '',
      log.service_name || '',
      log.booking_method || '',
      log.status,
      log.slot_time_requested ? new Date(log.slot_time_requested).toLocaleString() : '',
      log.slot_time_booked ? new Date(log.slot_time_booked).toLocaleString() : '',
      log.error_message || ''
    ]);

    const csvContent = [headers, ...csvData]
      .map(row => row.map(field => `"${field}"`).join(','))
      .join('\n');

    const blob = new Blob([csvContent], { type: 'text/csv' });
    const url = window.URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = `booking-logs-${new Date().toISOString().split('T')[0]}.csv`;
    document.body.appendChild(a);
    a.click();
    document.body.removeChild(a);
    window.URL.revokeObjectURL(url);
  };

  // Test booking function
  const testBooking = async () => {
    setLoading(true);
    try {
      const testData = {
        shopId: shopSettings.shopId,
        customerId: 'test-customer',
        customerName: 'Test Customer',
        customerPhone: '+1234567890',
        staffId: 'test-staff',
        serviceId: 'test-service',
        serviceName: 'Test Service',
        requestedSlot: new Date(Date.now() + 24 * 60 * 60 * 1000).toISOString(), // Tomorrow
        forceAutomation: true
      };

      const response = await fetch(`${API_BASE_URL}/api/book`, {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
        },
        body: JSON.stringify(testData)
      });

      const data = await response.json();
      
      if (data.success) {
        alert(`Test booking successful! Order ID: ${data.orderId}`);
        fetchBookingLogs(); // Refresh logs
      } else {
        alert(`Test booking failed: ${data.error}`);
      }
    } catch (error) {
      console.error('Test booking error:', error);
      alert('Test booking failed');
    } finally {
      setLoading(false);
    }
  };

  useEffect(() => {
    fetchBookingLogs();
  }, []);

  return (
    <div className="App">
      <header className="app-header">
        <h1>🤖 Automated Booking System Dashboard</h1>
        <nav className="nav-tabs">
          <button 
            className={activeTab === 'logs' ? 'active' : ''} 
            onClick={() => setActiveTab('logs')}
          >
            📊 Booking Logs
          </button>
          <button 
            className={activeTab === 'settings' ? 'active' : ''} 
            onClick={() => setActiveTab('settings')}
          >
            ⚙️ Shop Settings
          </button>
          <button 
            className={activeTab === 'test' ? 'active' : ''} 
            onClick={() => setActiveTab('test')}
          >
            🧪 Test Booking
          </button>
        </nav>
      </header>

      <main className="main-content">
        {activeTab === 'logs' && (
          <LogsTab 
            bookingLogs={bookingLogs}
            loading={loading}
            filters={filters}
            setFilters={setFilters}
            fetchBookingLogs={fetchBookingLogs}
            exportToCSV={exportToCSV}
          />
        )}
        
        {activeTab === 'settings' && (
          <SettingsTab 
            shopSettings={shopSettings}
            setShopSettings={setShopSettings}
            saveShopSettings={saveShopSettings}
            loading={loading}
          />
        )}
        
        {activeTab === 'test' && (
          <TestTab 
            testBooking={testBooking}
            loading={loading}
            shopSettings={shopSettings}
          />
        )}
      </main>
    </div>
  );
}

// Logs Tab Component
function LogsTab({ bookingLogs, loading, filters, setFilters, fetchBookingLogs, exportToCSV }) {
  const handleFilterChange = (key, value) => {
    setFilters(prev => ({ ...prev, [key]: value }));
  };

  const getStatusBadge = (status) => {
    const statusColors = {
      'SUCCESS': 'success',
      'FAILED': 'error',
      'PENDING': 'warning'
    };
    return `status-badge ${statusColors[status] || 'default'}`;
  };

  return (
    <div className="tab-content">
      <div className="section-header">
        <h2>Booking Logs</h2>
        <div className="action-buttons">
          <button onClick={fetchBookingLogs} disabled={loading} className="btn primary">
            🔄 Refresh
          </button>
          <button onClick={exportToCSV} disabled={loading || bookingLogs.length === 0} className="btn secondary">
            📥 Export CSV
          </button>
        </div>
      </div>

      <div className="filters-section">
        <div className="filters-grid">
          <input
            type="text"
            placeholder="Shop ID"
            value={filters.shopId}
            onChange={(e) => handleFilterChange('shopId', e.target.value)}
          />
          <select
            value={filters.status}
            onChange={(e) => handleFilterChange('status', e.target.value)}
          >
            <option value="">All Statuses</option>
            <option value="SUCCESS">Success</option>
            <option value="FAILED">Failed</option>
            <option value="PENDING">Pending</option>
          </select>
          <select
            value={filters.method}
            onChange={(e) => handleFilterChange('method', e.target.value)}
          >
            <option value="">All Methods</option>
            <option value="API">API</option>
            <option value="AUTOMATION">Automation</option>
          </select>
          <input
            type="date"
            value={filters.startDate}
            onChange={(e) => handleFilterChange('startDate', e.target.value)}
          />
          <input
            type="date"
            value={filters.endDate}
            onChange={(e) => handleFilterChange('endDate', e.target.value)}
          />
          <button onClick={fetchBookingLogs} className="btn primary">
            Apply Filters
          </button>
        </div>
      </div>

      {loading ? (
        <div className="loading">Loading booking logs...</div>
      ) : (
        <div className="table-container">
          <table className="logs-table">
            <thead>
              <tr>
                <th>Order ID</th>
                <th>Timestamp</th>
                <th>Customer</th>
                <th>Service</th>
                <th>Method</th>
                <th>Status</th>
                <th>Requested Slot</th>
                <th>Booked Slot</th>
                <th>Error</th>
              </tr>
            </thead>
            <tbody>
              {bookingLogs.length === 0 ? (
                <tr>
                  <td colSpan="9" className="no-data">No booking logs found</td>
                </tr>
              ) : (
                bookingLogs.map((log) => (
                  <tr key={log.id}>
                    <td className="order-id">{log.order_id}</td>
                    <td>{new Date(log.timestamp).toLocaleString()}</td>
                    <td>
                      <div className="customer-info">
                        <div>{log.customer_name || 'N/A'}</div>
                        <div className="phone">{log.customer_phone || ''}</div>
                      </div>
                    </td>
                    <td>{log.service_name || 'N/A'}</td>
                    <td>
                      <span className={`method-badge ${log.booking_method?.toLowerCase()}`}>
                        {log.booking_method || 'N/A'}
                      </span>
                    </td>
                    <td>
                      <span className={getStatusBadge(log.status)}>
                        {log.status}
                      </span>
                    </td>
                    <td>
                      {log.slot_time_requested 
                        ? new Date(log.slot_time_requested).toLocaleString() 
                        : 'N/A'}
                    </td>
                    <td>
                      {log.slot_time_booked 
                        ? new Date(log.slot_time_booked).toLocaleString() 
                        : 'N/A'}
                    </td>
                    <td className="error-cell">
                      {log.error_message && (
                        <span title={log.error_message} className="error-text">
                          {log.error_message.length > 50 
                            ? log.error_message.substring(0, 50) + '...' 
                            : log.error_message}
                        </span>
                      )}
                    </td>
                  </tr>
                ))
              )}
            </tbody>
          </table>
        </div>
      )}
    </div>
  );
}

// Settings Tab Component
function SettingsTab({ shopSettings, setShopSettings, saveShopSettings, loading }) {
  const handleInputChange = (key, value) => {
    setShopSettings(prev => ({ ...prev, [key]: value }));
  };

  return (
    <div className="tab-content">
      <div className="section-header">
        <h2>Shop Settings</h2>
      </div>

      <form onSubmit={saveShopSettings} className="settings-form">
        <div className="form-group">
          <label htmlFor="shopId">Shop ID *</label>
          <input
            type="text"
            id="shopId"
            value={shopSettings.shopId}
            onChange={(e) => handleInputChange('shopId', e.target.value)}
            placeholder="Enter your shop ID"
            required
          />
        </div>

        <div className="form-group">
          <label htmlFor="shopName">Shop Name *</label>
          <input
            type="text"
            id="shopName"
            value={shopSettings.shopName}
            onChange={(e) => handleInputChange('shopName', e.target.value)}
            placeholder="Enter shop name"
            required
          />
        </div>

        <div className="form-group">
          <label htmlFor="booksyApiKey">Booksy API Key</label>
          <input
            type="password"
            id="booksyApiKey"
            value={shopSettings.booksyApiKey}
            onChange={(e) => handleInputChange('booksyApiKey', e.target.value)}
            placeholder="Enter Booksy API key (optional)"
          />
          <small>Leave empty to use automation only</small>
        </div>

        <div className="form-group">
          <label htmlFor="booksyBusinessId">Booksy Business ID</label>
          <input
            type="text"
            id="booksyBusinessId"
            value={shopSettings.booksyBusinessId}
            onChange={(e) => handleInputChange('booksyBusinessId', e.target.value)}
            placeholder="Enter Booksy business ID"
          />
        </div>

        <div className="form-group checkbox-group">
          <label>
            <input
              type="checkbox"
              checked={shopSettings.automationEnabled}
              onChange={(e) => handleInputChange('automationEnabled', e.target.checked)}
            />
            Enable Browser Automation
          </label>
          <small>Allow fallback to browser automation when API fails</small>
        </div>

        <button type="submit" disabled={loading} className="btn primary large">
          {loading ? 'Saving...' : 'Save Settings'}
        </button>
      </form>
    </div>
  );
}

// Test Tab Component
function TestTab({ testBooking, loading, shopSettings }) {
  return (
    <div className="tab-content">
      <div className="section-header">
        <h2>Test Booking System</h2>
      </div>

      <div className="test-section">
        <div className="test-info">
          <h3>Test Automation Booking</h3>
          <p>This will create a test booking using browser automation to verify the system is working correctly.</p>
          
          <div className="test-details">
            <strong>Test Configuration:</strong>
            <ul>
              <li>Shop ID: {shopSettings.shopId || 'Not configured'}</li>
              <li>Method: Browser Automation (forced)</li>
              <li>Customer: Test Customer</li>
              <li>Slot: Tomorrow at current time</li>
            </ul>
          </div>

          {!shopSettings.shopId && (
            <div className="warning">
              ⚠️ Please configure shop settings first before running tests.
            </div>
          )}
        </div>

        <button 
          onClick={testBooking} 
          disabled={loading || !shopSettings.shopId} 
          className="btn primary large"
        >
          {loading ? 'Running Test...' : '🧪 Run Test Booking'}
        </button>
      </div>
    </div>
  );
}

export default App;