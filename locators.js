// Locators.js - TEST CASE SPECIFIC VIEW

let locatorsData = {};
let currentTestCaseId = null;

document.addEventListener('DOMContentLoaded', () => {
  loadLocators();
  
  // Listen for updates
  chrome.runtime.onMessage.addListener((message, sender, sendResponse) => {
    if (message.action === 'UPDATE_LOCATORS') {
      locatorsData = message.locators;
      displayLocators();
    }
    return true;
  });
  
  // Poll for updates every 2 seconds
  setInterval(() => {
    loadLocators();
  }, 2000);
});

function loadLocators() {
  chrome.runtime.sendMessage({ action: 'GET_LOCATORS' }, (response) => {
    if (response && response.locators) {
      locatorsData = response.locators;
      displayLocators();
    }
  });
  
  // Also get current test case
  chrome.runtime.sendMessage({ action: 'GET_CURRENT_SUITE' }, (response) => {
    if (response && response.suite && response.suite.testCases.length > 0) {
      const currentTC = response.suite.testCases[response.suite.testCases.length - 1];
      currentTestCaseId = currentTC.testNode.testCaseID;
      displayLocators();
    }
  });
}

function displayLocators() {
  const tbody = document.getElementById('locatorsTable');
  
  // Filter locators by current test case ID
  const filteredLocators = Object.values(locatorsData).filter(locator => {
    return !currentTestCaseId || locator.testCaseId === currentTestCaseId;
  });
  
  if (filteredLocators.length === 0) {
    tbody.innerHTML = `
      <tr>
        <td colspan="8">
          <div class="empty-state">
            <p>🎬 ${currentTestCaseId ? `No locators for ${currentTestCaseId} yet` : 'Start recording to see locators'}</p>
          </div>
        </td>
      </tr>
    `;
    updateSummary([], 0, 0, 0);
    return;
  }
  
  // Clear table
  tbody.innerHTML = '';
  
  // Add rows
  let step = 1;
  filteredLocators.forEach((locator) => {
    const row = document.createElement('tr');
    
    // Quality badge
    let qualityBadge = '';
    if (locator.quality === 'good') {
      qualityBadge = '<span class="quality-badge quality-good">✅ Good</span>';
    } else if (locator.quality === 'medium') {
      qualityBadge = '<span class="quality-badge quality-medium">⚠️ Medium</span>';
    } else {
      qualityBadge = '<span class="quality-badge quality-bad">❌ Bad</span>';
    }
    
    // Type badge
    let typeBadge = '';
    if (locator.type === 'clickElement') {
      typeBadge = '<span class="type" style="background:#10b981;">CLICK</span>';
    } else if (locator.type === 'typeTextWithTabKey' || locator.type === 'typeTextWithEnter') {
      typeBadge = '<span class="type" style="background:#3b82f6;">INPUT</span>';
    } else if (locator.type === 'selectOption') {
      typeBadge = '<span class="type" style="background:#8b5cf6;">SELECT</span>';
    }
    
    row.innerHTML = `
      <td style="color:#f59e0b;font-weight:600;">${locator.testCaseId}</td>
      <td style="color:#94a3b8;">${step}</td>
      <td class="property-name">${locator.propertyName}</td>
      <td class="xpath" title="${locator.xpath}">${locator.xpath}</td>
      <td>${typeBadge}</td>
      <td class="value">${locator.value}</td>
      <td style="color:#94a3b8;font-size:11px;">${locator.xpathparams.join(', ') || '-'}</td>
      <td>${qualityBadge}</td>
    `;
    
    tbody.appendChild(row);
    step++;
  });
  
  // Update summary
  const goodCount = filteredLocators.filter(l => l.quality === 'good').length;
  const mediumCount = filteredLocators.filter(l => l.quality === 'medium').length;
  const badCount = filteredLocators.filter(l => l.quality === 'bad').length;
  
  updateSummary(filteredLocators, goodCount, mediumCount, badCount);
}

function updateSummary(locators, good, medium, bad) {
  document.getElementById('totalSteps').textContent = locators.length;
  document.getElementById('goodCount').textContent = good;
  document.getElementById('mediumCount').textContent = medium;
  document.getElementById('badCount').textContent = bad;
  
  const score = locators.length > 0 
    ? Math.round((good / locators.length) * 100) 
    : 0;
  document.getElementById('qualityScore').textContent = score + '%';
  
  // Update header to show current TC
  if (currentTestCaseId) {
    const header = document.querySelector('h1');
    if (header) {
      header.textContent = `🔑 Locators Manager - ${currentTestCaseId}`;
    }
  }
}