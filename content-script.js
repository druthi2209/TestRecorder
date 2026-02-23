// Content Script - FIXED: Recording scope + Page validation

(function() {
  'use strict';
  
  // ============= STATE VARIABLES =============
  let recording = false;  
  let hasBeenInitialized = false;
  let currentTestCaseId = null;
  let stepCounter = 0;
  let lastRecordedTime = null;
  let lastPageUrl = window.location.href;
  let pageMonitorInterval = null;
  
  const CONFIG = {
    DEBOUNCE_INPUT: 800,
    AUTO_SLEEP_MS: 1500
  };
  
  console.log('🔒 TestEnsure loaded - Checking recording state...');
  
  // Check if recording was active before page load
  chrome.storage.local.get(['isRecording', 'currentTestCaseId'], (result) => {
    if (result.isRecording && result.currentTestCaseId) {
      // Resume recording automatically
      recording = true;
      hasBeenInitialized = true;
      currentTestCaseId = result.currentTestCaseId;
      stepCounter = 0;
      lastRecordedTime = Date.now();
      lastPageUrl = window.location.href;
      startPageMonitoring();
      console.log('✅ Recording RESUMED on new page:', currentTestCaseId);
    } else {
      console.log('🔒 Recording is OFF');
    }
  });
  
  // ============= RESTORE RECORDING STATE ON PAGE LOAD =============
  // Check if we were recording before navigation
  chrome.storage.local.get(['isRecording', 'currentTestCaseId'], (result) => {
    if (result.isRecording && result.currentTestCaseId) {
      // Restore recording state
      recording = true;
      hasBeenInitialized = true;
      currentTestCaseId = result.currentTestCaseId;
      lastRecordedTime = Date.now();
      lastPageUrl = window.location.href;
      startPageMonitoring();
      console.log('✅ Recording RESUMED after navigation:', currentTestCaseId);
    }
  });
  
  // ============= ELEMENT NAMING =============
  
  function getSmartElementName(element) {
    const tag = element.tagName.toLowerCase();
    
    const testId = element.getAttribute('data-testid');
    if (testId) return cleanName(testId);
    
    if (element.id && isStableId(element.id)) {
      return cleanName(element.id);
    }
    
    if (element.name) return cleanName(element.name);
    
    // For input/textarea/select - try label, placeholder, aria-label
    if (tag === 'input' || tag === 'textarea' || tag === 'select') {
      const label = findLabelForInput(element);
      if (label) return cleanName(label);
      
      const placeholder = element.getAttribute('placeholder');
      if (placeholder) return cleanName(placeholder);
      
      const ariaLabel = element.getAttribute('aria-label');
      if (ariaLabel) return cleanName(ariaLabel);
      
      // Add type context for inputs
      const inputType = element.getAttribute('type');
      if (inputType) {
        return `${inputType}_input`;
      }
    }
    
    // For buttons/links - use text content
    if (tag === 'button' || tag === 'a') {
      const text = getVisibleText(element);
      if (text) {
        const cleanText = cleanName(text);
        // Ensure doesn't start with number
        if (/^\d/.test(cleanText)) {
          return `btn_${cleanText}`;
        }
        return `${cleanText}_btn`;
      }
      
      const ariaLabel = element.getAttribute('aria-label');
      if (ariaLabel) return cleanName(ariaLabel) + '_btn';
    }
    
    // For images - use alt text
    if (tag === 'img') {
      const alt = element.getAttribute('alt');
      if (alt) return cleanName(alt) + '_img';
    }
    
    // For generic elements, use class or role
    const role = element.getAttribute('role');
    if (role) {
      stepCounter++;
      return `${cleanName(role)}_${stepCounter}`;
    }
    
    const classList = Array.from(element.classList);
    if (classList.length > 0) {
      const firstClass = classList[0];
      if (firstClass && firstClass.length < 30) {
        stepCounter++;
        return `${cleanName(firstClass)}_${stepCounter}`;
      }
    }
    
    // Last resort - tag + counter
    stepCounter++;
    return `${tag}_${stepCounter}`;
  }
  
  function findLabelForInput(input) {
    if (input.id) {
      const label = document.querySelector(`label[for="${input.id}"]`);
      if (label) return getVisibleText(label);
    }
    
    const parentLabel = input.closest('label');
    if (parentLabel) return getVisibleText(parentLabel);
    
    return null;
  }
  
  function isStableId(id) {
    if (!id || id.length < 1 || id.length > 30) return false;
    if (/^[:][a-z0-9]+:?$/i.test(id)) return false;
    if (/^[a-z0-9]{8,}$/i.test(id)) return false;
    if (id.startsWith('react-') || id.startsWith('mui-')) return false;
    return true;
  }
  
  function getVisibleText(element) {
    if (!element) return '';
    let text = element.textContent || element.innerText || '';
    text = text.trim().replace(/\s+/g, ' ');
    if (text.length > 50) text = text.substring(0, 50);
    return text;
  }
  
  function cleanName(name) {
    if (!name) return '';
    
    let cleaned = name.trim().toLowerCase()
      .replace(/[^a-z0-9_]/g, '_')
      .replace(/_+/g, '_')
      .replace(/^_|_$/g, '');
    
    // If starts with number, prefix with descriptive text
    if (/^\d/.test(cleaned)) {
      cleaned = 'element_' + cleaned;
    }
    
    // Limit length
    if (cleaned.length > 60) {
      cleaned = cleaned.substring(0, 60);
    }
    
    return cleaned || 'element';
  }
  
  // ============= XPATH GENERATION =============
  
  function generateXPath(element) {
    const tag = element.tagName.toLowerCase();
    
    // ===== PRIORITY 1: Unique Stable ID ⭐⭐⭐⭐⭐ =====
    if (element.id && isStableId(element.id)) {
      // Avoid auto-generated IDs
      if (!isAutoGeneratedId(element.id)) {
        const xpath = `//*[@id="${element.id}"]`;
        if (isUniqueXPath(xpath, element)) {
          return xpath;
        }
      }
    }
    
    // ===== PRIORITY 2: aria-label (non-dynamic) ⭐⭐⭐⭐⭐ =====
    const ariaLabel = element.getAttribute('aria-label');
    if (ariaLabel && ariaLabel.length > 2 && ariaLabel.length < 80) {
      // Avoid dynamic values like "2 items in cart"
      if (!isDynamicValue(ariaLabel)) {
        const xpath = `//*[@aria-label="${escapeXPath(ariaLabel)}"]`;
        if (isUniqueXPath(xpath, element)) {
          return xpath;
        }
      }
      
      // Try partial match for slightly dynamic values
      const staticPart = extractStaticPart(ariaLabel);
      if (staticPart && staticPart.length > 5) {
        const xpath = `//*[contains(@aria-label,"${escapeXPath(staticPart)}")]`;
        if (isUniqueXPath(xpath, element)) {
          return xpath;
        }
      }
    }
    
    // ===== PRIORITY 3: name Attribute (meaningful) ⭐⭐⭐⭐ =====
    if (element.name && isMeaningfulName(element.name)) {
      const xpath = `//${tag}[@name="${element.name}"]`;
      if (isUniqueXPath(xpath, element)) {
        return xpath;
      }
    }
    
    // ===== PRIORITY 4: Text Content ⭐⭐⭐⭐ =====
    if (tag === 'button' || tag === 'a' || tag === 'span' || tag === 'label') {
      const text = getVisibleText(element);
      if (text && text.length > 2 && text.length < 50) {
        // Try exact match
        let xpath = `//${tag}[text()='${escapeXPath(text)}']`;
        if (isUniqueXPath(xpath, element)) {
          return xpath;
        }
        
        // Try contains (better for nested elements)
        xpath = `//${tag}[contains(text(),'${escapeXPath(text)}')]`;
        if (isUniqueXPath(xpath, element)) {
          return xpath;
        }
        
        // Try normalize-space
        xpath = `//${tag}[normalize-space(text())='${escapeXPath(text.trim())}']`;
        if (isUniqueXPath(xpath, element)) {
          return xpath;
        }
      }
    }
    
    // ===== PRIORITY 5: data-* Attributes ⭐⭐⭐⭐ =====
    const dataAttrs = Array.from(element.attributes)
      .filter(attr => attr.name.startsWith('data-') && 
                     attr.value && 
                     attr.value.length > 0 && 
                     attr.value.length < 50)
      .filter(attr => !attr.name.includes('reactid') && 
                     !attr.name.includes('react-') &&
                     !/\d{10,}/.test(attr.value)); // No timestamps
    
    for (const attr of dataAttrs) {
      const xpath = `//*[@${attr.name}="${escapeXPath(attr.value)}"]`;
      if (isUniqueXPath(xpath, element)) {
        return xpath;
      }
    }
    
    // ===== PRIORITY 6: value Attribute (for inputs/buttons) ⭐⭐⭐⭐ =====
    if ((tag === 'input' || tag === 'button') && element.value) {
      const value = element.value.trim();
      if (value.length > 0 && value.length < 50 && !isDynamicValue(value)) {
        const xpath = `//${tag}[@value="${escapeXPath(value)}"]`;
        if (isUniqueXPath(xpath, element)) {
          return xpath;
        }
      }
    }
    
    // ===== PRIORITY 7: placeholder ⭐⭐⭐⭐ =====
    const placeholder = element.getAttribute('placeholder');
    if (placeholder && placeholder.length > 2 && placeholder.length < 50) {
      const xpath = `//input[@placeholder="${escapeXPath(placeholder)}"]`;
      if (isUniqueXPath(xpath, element)) {
        return xpath;
      }
    }
    
    // ===== PRIORITY 8: title Attribute ⭐⭐⭐ =====
    const title = element.getAttribute('title');
    if (title && title.length > 2 && title.length < 50 && !isDynamicValue(title)) {
      const xpath = `//*[@title="${escapeXPath(title)}"]`;
      if (isUniqueXPath(xpath, element)) {
        return xpath;
      }
    }
    
    // ===== PRIORITY 9: Stable Parent ID + Child Tag ⭐⭐⭐ =====
    const parentWithId = findParentWithStableId(element);
    if (parentWithId) {
      const xpath = `//*[@id="${parentWithId.id}"]//${tag}`;
      if (isUniqueXPath(xpath, element)) {
        return xpath;
      }
      
      // Try with contains href for links
      if (tag === 'a' && element.href) {
        const hrefPart = getStableHrefPart(element.href);
        if (hrefPart) {
          const xpath = `//*[@id="${parentWithId.id}"]//a[contains(@href,"${hrefPart}")]`;
          if (isUniqueXPath(xpath, element)) {
            return xpath;
          }
        }
      }
      
      // Try with text for buttons/links
      const text = getVisibleText(element);
      if (text && text.length > 2 && text.length < 30) {
        const xpath = `//*[@id="${parentWithId.id}"]//${tag}[contains(text(),'${escapeXPath(text)}')]`;
        if (isUniqueXPath(xpath, element)) {
          return xpath;
        }
      }
    }
    
    // ===== PRIORITY 10: Multiple Attributes ⭐⭐⭐ =====
    // Try type + class for inputs
    if (tag === 'input') {
      const type = element.getAttribute('type');
      const classList = getMeaningfulClasses(element);
      if (type && classList.length > 0) {
        const xpath = `//input[@type="${type}" and contains(@class,"${classList[0]}")]`;
        if (isUniqueXPath(xpath, element)) {
          return xpath;
        }
      }
    }
    
    // Try role + aria for generic elements
    const role = element.getAttribute('role');
    if (role) {
      const xpath = `//*[@role="${role}"]`;
      if (isUniqueXPath(xpath, element)) {
        return xpath;
      }
    }
    
    // ===== PRIORITY 11: Meaningful Single Class ⭐⭐ =====
    const classList = getMeaningfulClasses(element);
    if (classList.length > 0) {
      // Try most specific class first
      for (const cls of classList) {
        const xpath = `//${tag}[contains(@class,"${cls}")]`;
        if (isUniqueXPath(xpath, element)) {
          return xpath;
        }
      }
    }
    
    // ===== LAST RESORT: Build minimal path with parent context =====
    return buildMinimalPath(element);
  }
  
  // Helper: Check if ID is auto-generated
  function isAutoGeneratedId(id) {
    if (/autoid|auto-id|random|temp|uid/i.test(id)) return true;
    if (/^(id|element|div|span)[-_]?\d+$/i.test(id)) return true;
    if (id.match(/^[a-z]-[a-z0-9]{8,}$/i)) return true; // a-autoid-10
    return false;
  }
  
  // Helper: Check if value is dynamic
  function isDynamicValue(value) {
    // Check for numbers followed by common dynamic patterns
    if (/\d+\s*(item|product|result|notification|message)s?/i.test(value)) return true;
    if (/\d{4}-\d{2}-\d{2}/.test(value)) return true; // Dates
    if (/\d{1,2}:\d{2}/.test(value)) return true; // Times
    if (/^\d+$/.test(value.trim())) return true; // Pure numbers
    return false;
  }
  
  // Helper: Extract static part from dynamic string
  function extractStaticPart(text) {
    // "2 items in cart" → "items in cart"
    const match = text.match(/[^\d]+$/);
    if (match) return match[0].trim();
    
    // "Cart (2)" → "Cart"
    const match2 = text.match(/^[^\d(]+/);
    if (match2) return match2[0].trim();
    
    return null;
  }
  
  // Helper: Find parent with stable ID
  function findParentWithStableId(element, maxDepth = 5) {
    let current = element.parentElement;
    let depth = 0;
    
    while (current && depth < maxDepth) {
      if (current.id && isStableId(current.id) && !isAutoGeneratedId(current.id)) {
        return current;
      }
      current = current.parentElement;
      depth++;
    }
    
    return null;
  }
  
  // Helper: Extract stable part of href
  function getStableHrefPart(href) {
    try {
      const url = new URL(href, window.location.origin);
      const path = url.pathname;
      
      // Extract meaningful parts
      if (path.includes('/dp/')) return '/dp/'; // Amazon product
      if (path.includes('/product/')) return '/product/';
      if (path.includes('/cart')) return '/cart';
      if (path.includes('/checkout')) return '/checkout';
      
      // Get last significant segment
      const segments = path.split('/').filter(s => s.length > 2);
      if (segments.length > 0) {
        return segments[segments.length - 1].substring(0, 20);
      }
    } catch (e) {
      // Invalid URL
    }
    
    return null;
  }
  
  // Helper: Build minimal path as last resort
  function buildMinimalPath(element) {
    const tag = element.tagName.toLowerCase();
    
    // Try parent with stable ID + position
    const parentWithId = findParentWithStableId(element);
    if (parentWithId) {
      const siblings = Array.from(parentWithId.querySelectorAll(tag));
      const position = siblings.indexOf(element) + 1;
      
      if (position > 0 && siblings.length < 10) {
        return `//*[@id="${parentWithId.id}"]//${tag}[${position}]`;
      }
    }
    
    // Try data-component-type (Amazon specific)
    let current = element.parentElement;
    while (current && current !== document.body) {
      const componentType = current.getAttribute('data-component-type');
      if (componentType) {
        const siblings = Array.from(current.querySelectorAll(tag));
        const position = siblings.indexOf(element) + 1;
        
        if (position > 0) {
          return `//div[@data-component-type="${componentType}"]//${tag}[${position}]`;
        }
      }
      current = current.parentElement;
    }
    
    // Absolute last resort: just tag with position
    const allOfType = Array.from(document.querySelectorAll(tag));
    const position = allOfType.indexOf(element) + 1;
    return `//${tag}[${position}]`;
  }
    
  
  function isMeaningfulName(name) {
    // Reject pure numbers
    if (/^\d+$/.test(name)) return false;
    
    // Reject single characters
    if (name.length < 2) return false;
    
    // Reject generic patterns
    if (/^(input|button|select|field)_?\d+$/i.test(name)) return false;
    
    return true;
  }
  
  function isUniqueXPath(xpath, targetElement) {
    try {
      const result = document.evaluate(
        xpath,
        document,
        null,
        XPathResult.ORDERED_NODE_SNAPSHOT_TYPE,
        null
      );
      
      // Should find exactly 1 element and it should be our target
      return result.snapshotLength === 1 && result.snapshotItem(0) === targetElement;
    } catch (e) {
      return false;
    }
  }
  
  function getMeaningfulClasses(element) {
    const classes = Array.from(element.classList);
    return classes.filter(cls => {
      // Filter out generic/utility classes
      if (cls.length > 40) return false;
      if (cls.length < 3) return false;  // Too short
      if (/^[a-z0-9]{8,}$/i.test(cls)) return false;  // Random hash
      
      // Filter framework-generated classes
      if (cls.match(/^(css|jss|makeStyles|MuiBox|MuiGrid)-/)) return false;
      
      // Filter CSS-in-JS patterns (webpack/next.js/styled-components)
      if (cls.match(/__[A-Za-z0-9]{5,}$/)) return false;  // EditorialTile__container__MuV7R
      if (cls.match(/_[0-9a-f]{6,}$/i)) return false;     // component_a1b2c3
      if (cls.match(/^[A-Z][a-zA-Z]+__/)) return false;   // Component__anything
      
      // Amazon-specific: Filter generic utility classes
      if (cls.match(/^a-(size|spacing|color|text|ws)-/)) return false;
      if (cls === 'a-link-normal') return false;
      if (cls === 'a-declarative') return false;
      if (cls === 'aok-block') return false;
      if (cls === 'aok-inline-block') return false;
      if (cls.match(/^a-(column|row|section|box|container|button-input|button-inner)$/)) return false;
      
      // Filter search/grid generic classes
      if (cls.match(/^s-(image|no-outline|search|result)/)) return false;
      
      // Filter generic layout classes
      if (/^(col|row|container|wrapper|item|element|overlay)-?\d*$/i.test(cls)) return false;
      
      // Filter "rush-component" type generic classes
      if (cls === 'rush-component') return false;
      
      return true;
    });
  }
  
  function buildUniqueSmartPath(element) {
    const xpath = buildSmartPath(element);
    
    // Check if unique
    if (isUniqueXPath(xpath, element)) {
      return xpath;
    }
    
    // Not unique - add position
    return addPositionToXPath(element);
  }
  
  function addPositionToXPath(element) {
    // Get position among siblings of same type
    const tag = element.tagName.toLowerCase();
    const siblings = Array.from(element.parentElement.children).filter(
      el => el.tagName.toLowerCase() === tag
    );
    const position = siblings.indexOf(element) + 1;
    
    // Try parent context first
    const parent = element.parentElement;
    if (parent && parent.id && isStableId(parent.id)) {
      return `//*[@id="${parent.id}"]//${tag}[${position}]`;
    }
    
    // Use smart path with position
    const smartPath = buildSmartPath(element);
    // Remove leading // and add position
    const pathWithoutPrefix = smartPath.replace(/^\/\//, '');
    return `//(${pathWithoutPrefix})[${position}]`;
  }
  
  function buildSmartPath(element) {
    const tag = element.tagName.toLowerCase();
    
    // Strategy 1: Find closest parent with stable ID
    let current = element.parentElement;
    while (current && current.nodeType === Node.ELEMENT_NODE) {
      if (current.id && isStableId(current.id)) {
        // Found stable parent ID - use simple path from there
        return `//*[@id="${current.id}"]//${tag}`;
      }
      current = current.parentElement;
    }
    
    // Strategy 2: Use data attributes if available
    const dataAttrs = Array.from(element.attributes).filter(attr => 
      attr.name.startsWith('data-') && attr.value && attr.value.length < 50
    );
    if (dataAttrs.length > 0) {
      const attr = dataAttrs[0];
      return `//${tag}[@${attr.name}="${attr.value}"]`;
    }
    
    // Strategy 3: Build minimal 2-level path max
    const parts = [];
    current = element;
    let depth = 0;
    
    while (current && current.nodeType === Node.ELEMENT_NODE && depth < 2) {
      const currentTag = current.tagName.toLowerCase();
      
      if (current.id && isStableId(current.id)) {
        parts.unshift(`${currentTag}[@id="${current.id}"]`);
        break;
      } else if (current.name && isMeaningfulName(current.name)) {
        parts.unshift(`${currentTag}[@name="${current.name}"]`);
        break;
      } else {
        // Just use tag name - keep it simple
        parts.unshift(currentTag);
      }
      
      current = current.parentNode;
      depth++;
    }
    
    return '//' + parts.join('//');
  }
  
  function escapeXPath(str) {
    if (!str) return '';
    return str.replace(/'/g, "\\'").replace(/"/g, '\\"');
  }
  
  function extractXPathParams(xpath) {
    const params = [];
    
    const nameMatch = xpath.match(/@name="([^"]+)"/);
    if (nameMatch) params.push(nameMatch[1]);
    
    const classMatches = xpath.matchAll(/contains\(@class,"([^"]+)"\)/g);
    for (const match of classMatches) {
      params.push(match[1]);
    }
    
    const textMatch = xpath.match(/text\(\)='([^']+)'/);
    if (textMatch) params.push(textMatch[1]);
    
    return params;
  }
  
  // ============= STEP CREATION =============
  
  function createTestEnsureStep(action, element, value = null) {
    const elementName = getSmartElementName(element);
    const xpath = generateXPath(element);
    const xpathparams = extractXPathParams(xpath);
    
    let step = null;
    
    switch (action) {
      case 'click':
        step = {
          clickElement: [{
            [elementName]: {
              xpathparams: xpathparams,
              testStepDescription: `Click on ${elementName}`,
              _xpath: xpath,
              ignore: 'no',
              waitTime: '0'
            }
          }]
        };
        break;
        
      case 'type':
        const paramValue = value ? `$${elementName}` : '';
        step = {
          typeTextWithTabKey: [{
            [elementName]: {
              xpathparams: xpathparams,
              testStepDescription: `Enter value in ${elementName}`,
              _xpath: xpath,
              ignore: 'no',
              waitTime: '0',
              value: paramValue,
              actualValue: value || '' // Store the actual typed value
            }
          }]
        };
        break;
        
      case 'select':
        step = {
          selectOption: [{
            [elementName]: {
              xpathparams: xpathparams,
              testStepDescription: `Select option in ${elementName}`,
              _xpath: xpath,
              ignore: 'no',
              waitTime: '0',
              value: value || ''
            }
          }]
        };
        break;
    }
    
    return step;
  }
  
  function createSleepStep(ms) {
    return {
      sleep: {
        sec: String(ms)
      }
    };
  }
  
  function createPageValidation(pageTitle) {
    const elementName = cleanName(pageTitle) || 'page_title';
    
    return {
      validate: [{
        isDisplayed: [{
          [elementName]: {
            xpathparams: [],
            continueTestNodes: false,
            testStepDescription: `Validate that ${pageTitle} page is displayed`,
            _xpath: "//body"
          }
        }]
      }]
    };
  }
  
  // ============= PAGE CHANGE DETECTION =============
  
  function checkForPageChange() {
    const currentUrl = window.location.href;
    
    if (lastPageUrl && lastPageUrl !== currentUrl) {
      console.log('📄 Page changed:', lastPageUrl, '→', currentUrl);
      
      // Add sleep step for page load
      const sleepStep = {
        sleep: {
          sec: "3000"
        }
      };
      recordStep(sleepStep);
      
      // Add validation for page load
      setTimeout(() => {
        const pageTitle = document.title;
        if (pageTitle && recording && hasBeenInitialized) {
          const validationStep = createPageValidation(pageTitle);
          recordStep(validationStep);
        }
      }, 500);
    }
    
    lastPageUrl = currentUrl;
  }
  
  function createPageValidation(pageTitle) {
    const elementName = cleanName(pageTitle) || 'page_title';
    
    // Try to find h1 for better validation
    const h1 = document.querySelector('h1');
    const xpath = h1 ? generateXPath(h1) : "//body";
    
    return {
      validate: [{
        isElementPresent: [{
          [elementName]: {
            xpathparams: extractXPathParams(xpath),
            continueTestNodes: false,
            _xpath: xpath
          }
        }]
      }]
    };
  }
  
  // ============= RECORDING =============
  
  function recordStep(step) {
    if (!recording || !hasBeenInitialized) {
      return;
    }
    
    if (!step) return;
    
    try {
      // Don't add auto-sleep during recording
      // Sleep will be added in export for timing
      
      chrome.runtime.sendMessage({
        action: 'RECORD_STEP',
        step: step
      }).catch(() => {});
      
      if (!step.sleep && !step.validate) {
        lastRecordedTime = Date.now();
      }
      
    } catch (error) {
      console.error('Error recording step:', error);
    }
  }
  
  // ============= PAGE MONITORING =============
  
  function startPageMonitoring() {
    if (pageMonitorInterval) return;
    
    pageMonitorInterval = setInterval(() => {
      if (recording && hasBeenInitialized) {
        checkForPageChange();
      }
    }, 1000);
    
    console.log('✅ Page monitoring started');
  }
  
  function stopPageMonitoring() {
    if (pageMonitorInterval) {
      clearInterval(pageMonitorInterval);
      pageMonitorInterval = null;
      console.log('⏹️ Page monitoring stopped');
    }
  }
  
  // ============= MESSAGE HANDLING =============
  
  chrome.runtime.onMessage.addListener((message, sender, sendResponse) => {
    console.log('📨 Content script message:', message.action);
    
    try {
      switch (message.action) {
        case 'START_RECORDING':
          if (!recording && !hasBeenInitialized) {
            recording = true;
            hasBeenInitialized = true;
            currentTestCaseId = message.testCaseId;
            stepCounter = 0;
            lastRecordedTime = Date.now();
            lastPageUrl = window.location.href;
            startPageMonitoring();
            
            // Save recording state so it persists across page navigation
            chrome.storage.local.set({
              isRecording: true,
              currentTestCaseId: currentTestCaseId
            });
            
            console.log('✅ Recording STARTED:', currentTestCaseId);
          } else {
            console.log('⚠️ Already recording or initialized');
          }
          sendResponse({ success: true });
          break;
          
        case 'STOP_RECORDING':
          recording = false;
          hasBeenInitialized = false;
          stopPageMonitoring();
          
          // Clear recording state
          chrome.storage.local.set({
            isRecording: false,
            currentTestCaseId: null
          });
          
          console.log('⏹️ Recording STOPPED');
          sendResponse({ success: true });
          break;
          
        case 'CHECK_RECORDING_STATE':
          sendResponse({ recording: recording, initialized: hasBeenInitialized });
          break;
          
        default:
          sendResponse({ success: false });
      }
    } catch (error) {
      console.error('Message handler error:', error);
      sendResponse({ success: false });
    }
    
    return true;
  });
  
  // ============= EVENT LISTENERS =============
  
  document.addEventListener('click', (e) => {
    if (!recording || !hasBeenInitialized) return;
    
    let targetElement = e.target;
    
    if (['SVG', 'PATH', 'I', 'IMG', 'SPAN'].includes(targetElement.tagName)) {
      const parentButton = targetElement.closest('button, a, [role="button"]');
      if (parentButton) targetElement = parentButton;
    }
    
    const step = createTestEnsureStep('click', targetElement);
    recordStep(step);
  }, true);
  
  let inputTimeout = null;
  document.addEventListener('input', (e) => {
    if (!recording || !hasBeenInitialized) return;
    
    clearTimeout(inputTimeout);
    inputTimeout = setTimeout(() => {
      // Only record if there's actual value
      if (e.target.value && e.target.value.trim()) {
        const step = createTestEnsureStep('type', e.target, e.target.value);
        recordStep(step);
      }
    }, CONFIG.DEBOUNCE_INPUT);
  }, true);
  
  document.addEventListener('change', (e) => {
    if (!recording || !hasBeenInitialized) return;
    
    const target = e.target;
    
    if (target.tagName === 'SELECT') {
      const step = createTestEnsureStep('select', target, target.value);
      recordStep(step);
    }
  }, true);
  
  console.log('✅ Content script loaded');
})();