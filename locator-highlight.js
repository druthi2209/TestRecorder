// Live Locator Highlighting Feature
// This feature highlights elements when you hover over recorded steps

(function() {
  'use strict';
  
  let highlightOverlay = null;
  let currentHighlightedElement = null;
  
  // Create highlight overlay
  function createHighlightOverlay() {
    if (highlightOverlay) return;
    
    highlightOverlay = document.createElement('div');
    highlightOverlay.id = 'test-recorder-highlight';
    highlightOverlay.style.cssText = `
      position: absolute;
      pointer-events: none;
      z-index: 999998;
      border: 3px solid #3b82f6;
      background: rgba(59, 130, 246, 0.1);
      box-shadow: 0 0 0 2px rgba(59, 130, 246, 0.3), 
                  0 0 20px rgba(59, 130, 246, 0.4);
      transition: all 0.15s ease-out;
      display: none;
      border-radius: 4px;
    `;
    
    document.body.appendChild(highlightOverlay);
  }
  
  // Highlight element using selectors
  function highlightElementBySelectors(selectors) {
    if (!selectors) {
      hideHighlight();
      return;
    }
    
    let element = null;
    
    // Try selectors in priority order
    const selectorStrategies = [
      { type: 'testId', selector: selectors.testId, method: 'querySelector' },
      { type: 'css', selector: selectors.css, method: 'querySelector' },
      { type: 'xpath', selector: selectors.xpath, method: 'xpath' }
    ];
    
    for (const strategy of selectorStrategies) {
      if (!strategy.selector) continue;
      
      try {
        if (strategy.method === 'xpath') {
          const result = document.evaluate(
            strategy.selector,
            document,
            null,
            XPathResult.FIRST_ORDERED_NODE_TYPE,
            null
          );
          element = result.singleNodeValue;
        } else {
          // For testId and CSS
          const selectorString = strategy.selector.includes('getByTestId') 
            ? `[data-testid="${strategy.selector.match(/'([^']+)'/)[1]}"]`
            : strategy.selector;
          element = document.querySelector(selectorString);
        }
        
        if (element) {
          console.log(`✅ Found element using ${strategy.type}:`, strategy.selector);
          break;
        }
      } catch (e) {
        console.warn(`⚠️ Failed to find element using ${strategy.type}:`, e.message);
      }
    }
    
    if (element) {
      showHighlight(element);
    } else {
      hideHighlight();
      console.warn('❌ Could not find element with any selector strategy');
    }
  }
  
  // Show highlight for an element
  function showHighlight(element) {
    if (!element) return;
    
    createHighlightOverlay();
    currentHighlightedElement = element;
    
    const rect = element.getBoundingClientRect();
    const scrollX = window.scrollX || window.pageXOffset;
    const scrollY = window.scrollY || window.pageYOffset;
    
    highlightOverlay.style.display = 'block';
    highlightOverlay.style.left = (rect.left + scrollX) + 'px';
    highlightOverlay.style.top = (rect.top + scrollY) + 'px';
    highlightOverlay.style.width = rect.width + 'px';
    highlightOverlay.style.height = rect.height + 'px';
    
    // Scroll element into view if not visible
    if (rect.bottom < 0 || rect.top > window.innerHeight) {
      element.scrollIntoView({ behavior: 'smooth', block: 'center' });
    }
  }
  
  // Hide highlight
  function hideHighlight() {
    if (highlightOverlay) {
      highlightOverlay.style.display = 'none';
    }
    currentHighlightedElement = null;
  }
  
  // Handle window resize/scroll - update highlight position
  function updateHighlightPosition() {
    if (currentHighlightedElement && highlightOverlay && highlightOverlay.style.display === 'block') {
      showHighlight(currentHighlightedElement);
    }
  }
  
  window.addEventListener('scroll', updateHighlightPosition, true);
  window.addEventListener('resize', updateHighlightPosition);
  
  // Listen for highlight messages from recorder panel
  chrome.runtime.onMessage.addListener((message, sender, sendResponse) => {
    if (message.action === 'HIGHLIGHT_ELEMENT') {
      highlightElementBySelectors(message.selectors);
      sendResponse({ success: true });
    } else if (message.action === 'HIDE_HIGHLIGHT') {
      hideHighlight();
      sendResponse({ success: true });
    }
    return true;
  });
  
  console.log('✨ Locator highlighting loaded');
})();