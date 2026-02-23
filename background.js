// Background.js - MULTIPLE SUITES SUPPORT + OPENAI API
console.log('🎬 Background script loaded');

let allSuites = {};
let currentSuiteName = null;
let currentSuite = null;
let testCaseCounter = 1;
let locatorsData = {};
let keepAliveInterval = null;
let isRecording = false;

const OLLAMA_HOSTS = ['http://127.0.0.1:11434', 'http://localhost:11434'];

function startKeepAlive() {
  if (keepAliveInterval) return;
  keepAliveInterval = setInterval(() => { console.log('⏰ Keepalive'); }, 20000);
}
startKeepAlive();

// ============= ON STARTUP =============
chrome.storage.local.get(['allSuites', 'currentSuiteName', 'isRecording'], (result) => {
  if (result.allSuites) {
    allSuites = result.allSuites;
    console.log('✅ Loaded suites:', Object.keys(allSuites));
  }
  if (result.currentSuiteName) {
    currentSuiteName = result.currentSuiteName;
    currentSuite = allSuites[currentSuiteName];
    if (currentSuite) testCaseCounter = currentSuite.testCases.length;
  }
  isRecording = result.isRecording || false;
  console.log('✅ Recording state restored:', isRecording);
});

// ============= DEDUPLICATION =============
function createStepFingerprint(step) {
  if (step.sleep) return `sleep_${step.sleep.sec}`;
  if (step.module) return `module_${step.module.call.methodName}`;
  if (step.validate) {
    const validationType = Object.keys(step.validate[0])[0];
    const validationData = step.validate[0][validationType][0];
    const elementName = Object.keys(validationData)[0];
    return `validate_${validationType}_${elementName}`;
  }
  const stepType = Object.keys(step)[0];
  const elementArray = step[stepType];
  const elementName = Object.keys(elementArray[0])[0];
  const stepData = elementArray[0][elementName];
  const xpath = stepData._xpath || '';
  if (stepType === 'typeTextWithTabKey' || stepType === 'typeTextWithEnter') {
    return `${stepType}_${xpath}_${stepData.value || ''}`;
  }
  return `${stepType}_${xpath}`;
}

// ============= STORAGE =============
function saveSuite() {
  if (currentSuite && currentSuiteName) {
    allSuites[currentSuiteName] = currentSuite;
    chrome.storage.local.set({
      allSuites, currentSuiteName, locatorsData, isRecording
    }, () => {
      if (chrome.runtime.lastError) console.error('❌ Error saving:', chrome.runtime.lastError);
    });
  }
}

// ============= ONE SINGLE MESSAGE HANDLER =============
chrome.runtime.onMessage.addListener((message, sender, sendResponse) => {
  console.log('📨 Background message:', message.action);

  // ── OPENAI API ────────────────────────────────────────────
  if (message.action === 'OPENAI_REQUEST') {
    (async () => {
      try {
        console.log('🤖 Calling OpenAI GPT-4o...');

        const r = await fetch('https://api.openai.com/v1/chat/completions', {
          method: 'POST',
          headers: {
            'Content-Type': 'application/json',
            'Authorization': `Bearer ${message.apiKey}`
          },
          body: JSON.stringify({
            model: 'gpt-4o',
            messages: [
              {
                role: 'system',
                content: 'You are a senior test automation architect specializing in enterprise test frameworks. You produce clean, professional TestEnsure JSON.'
              },
              {
                role: 'user',
                content: message.prompt
              }
            ],
            temperature: 0.1,
            max_tokens: 4096
          })
        });

        if (!r.ok) {
          const err = await r.json();
          console.error('❌ OpenAI error:', err);
          sendResponse({ error: err.error?.message || `API error: ${r.status}` });
          return;
        }

        const data = await r.json();
        console.log('✅ OpenAI response received');
        sendResponse({ response: data.choices[0].message.content });

      } catch (e) {
        console.error('❌ OpenAI request failed:', e);
        sendResponse({ error: e.message });
      }
    })();
    return true;
  }

  // ── OLLAMA PING (legacy support) ──────────────────────────
  if (message.action === 'OLLAMA_PING') {
    (async () => {
      for (const host of OLLAMA_HOSTS) {
        try {
          const r = await fetch(host + '/api/tags');
          if (r.ok) { sendResponse({ ok: true }); return; }
        } catch (e) { /* try next */ }
      }
      sendResponse({ ok: false });
    })();
    return true;
  }

  // ── OLLAMA REQUEST (streaming — legacy) ───────────────────
  if (message.action === 'OLLAMA_REQUEST') {
    (async () => {
      for (const host of OLLAMA_HOSTS) {
        try {
          console.log('🤖 Trying Ollama at:', host, 'model:', message.model);

          const r = await fetch(host + '/api/generate', {
            method: 'POST',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify({
              model: message.model,
              prompt: message.prompt,
              stream: true,
              options: {
                temperature: 0.1,
                num_predict: 4096,
                num_ctx: 8192
              }
            })
          });

          if (!r.ok) { console.log('❌ HTTP', r.status); continue; }

          console.log('✅ Streaming started...');
          let fullResponse = '';
          const reader = r.body.getReader();
          const decoder = new TextDecoder();

          while (true) {
            const { done, value } = await reader.read();
            if (done) break;

            const chunk = decoder.decode(value, { stream: true });
            const lines = chunk.split('\n').filter(l => l.trim());

            for (const line of lines) {
              try {
                const json = JSON.parse(line);
                if (json.response) fullResponse += json.response;
                if (json.done === true) {
                  console.log('✅ Ollama finished. Response length:', fullResponse.length);
                  sendResponse({ response: fullResponse });
                  return;
                }
              } catch (e) { /* partial line */ }
            }
          }

          if (fullResponse) {
            console.log('✅ Stream ended. Response length:', fullResponse.length);
            sendResponse({ response: fullResponse });
            return;
          }

        } catch (e) {
          console.log('❌ Host', host, 'error:', e.message);
        }
      }
      sendResponse({ error: 'Ollama unreachable on all hosts' });
    })();
    return true;
  }

  // ── SUITE MANAGEMENT ─────────────────────────────────────
  try {
    switch (message.action) {

      case 'CREATE_SUITE':
        handleCreateSuite(message, sendResponse);
        break;

      case 'START_RECORDING':
        handleStartRecording(message, sendResponse);
        break;

      case 'ADD_NEW_TESTCASE':
        handleAddTestCase(message, sendResponse);
        break;

      case 'RECORD_STEP':
        handleRecordStep(message, sendResponse);
        break;

      case 'STOP_RECORDING':
        handleStopRecording(message, sendResponse);
        break;

      case 'GET_ALL_SUITES':
        sendResponse({ suites: allSuites });
        break;

      case 'SET_CURRENT_SUITE':
        console.log('📦 SET_CURRENT_SUITE:', message.suiteName);
        if (message.suiteName && allSuites[message.suiteName]) {
          currentSuiteName = message.suiteName;
          currentSuite = allSuites[message.suiteName];
          testCaseCounter = currentSuite.testCases.length;
          saveSuite();
          sendResponse({ success: true });
        } else {
          sendResponse({ success: false, error: 'Suite not found' });
        }
        break;

      case 'GET_CURRENT_SUITE':
        sendResponse({ suite: currentSuite });
        break;

      case 'GET_SUITE_BY_NAME':
        sendResponse({ suite: allSuites[message.suiteName] });
        break;

      case 'GET_LOCATORS':
        sendResponse({ locators: locatorsData });
        break;

      case 'GET_RECORDING_STATE':
        sendResponse({ isRecording: isRecording });
        break;

      case 'EXPORT_SUITE':
        sendResponse({ suite: allSuites[message.suiteName] || currentSuite });
        break;

      case 'CLEAR_SUITE':
        if (message.suiteName) {
          delete allSuites[message.suiteName];
          if (currentSuiteName === message.suiteName) {
            currentSuiteName = null;
            currentSuite = null;
          }
        } else {
          allSuites = {};
          currentSuiteName = null;
          currentSuite = null;
        }
        testCaseCounter = 1;
        locatorsData = {};
        isRecording = false;
        chrome.storage.local.clear();
        sendResponse({ success: true });
        break;

      case 'HIGHLIGHT_ELEMENT_IN_PAGE':
      case 'HIDE_HIGHLIGHT_IN_PAGE':
        forwardToActiveTab(message, sendResponse);
        return true;

      default:
        sendResponse({ success: false, error: 'Unknown action' });
    }
  } catch (error) {
    console.error('❌ Error:', error);
    sendResponse({ success: false, error: error.message });
  }

  return true;
});

// ============= HANDLERS =============
function handleCreateSuite(message, sendResponse) {
  const tags = message.tags ? message.tags.split(',').map(t => t.trim()) : [];
  if (allSuites[message.suiteName]) {
    sendResponse({ success: false, error: `Suite "${message.suiteName}" already exists!` });
    return;
  }
  currentSuiteName = message.suiteName;
  currentSuite = {
    suiteName: message.suiteName,
    suiteDescription: message.suiteDescription,
    businessProcess: message.businessProcess || message.suiteDescription,
    testCases: []
  };
  testCaseCounter = 1;
  locatorsData = {};
  isRecording = false;
  const firstTestCase = {
    testNode: {
      testCaseID: `TC_${String(testCaseCounter).padStart(3, '0')}`,
      testCaseTitle: message.firstTestCaseTitle || 'Test_Case_1',
      testCaseDescription: `This test case validates the ${message.firstTestCaseTitle || 'functionality'}`,
      dependsOn: '',
      tags,
      priority: message.priority || 'P1',
      status: 'created',
      testCaseSteps: []
    }
  };
  currentSuite.testCases.push(firstTestCase);
  saveSuite();
  console.log('✅ Suite created:', currentSuiteName);
  sendResponse({ success: true, suiteId: currentSuite.suiteName, testCaseId: firstTestCase.testNode.testCaseID });
}

function handleStartRecording(message, sendResponse) {
  if (!currentSuite || currentSuite.testCases.length === 0) {
    sendResponse({ success: false, error: 'No suite created' }); return;
  }
  const currentTC = currentSuite.testCases[currentSuite.testCases.length - 1].testNode;
  currentTC.status = 'recording';
  isRecording = true;
  saveSuite();
  console.log('✅ Recording STARTED:', currentTC.testCaseID);
  chrome.tabs.query({ active: true, currentWindow: true }, (tabs) => {
    if (tabs && tabs[0]) {
      chrome.tabs.sendMessage(tabs[0].id, { action: 'START_RECORDING', testCaseId: currentTC.testCaseID }).catch(() => {});
    }
  });
  sendResponse({ success: true });
}

function handleAddTestCase(message, sendResponse) {
  if (!currentSuite) { sendResponse({ success: false, error: 'No suite active' }); return; }
  testCaseCounter++;
  const previousTestCaseId = currentSuite.testCases[currentSuite.testCases.length - 1].testNode.testCaseID;
  const tags = message.tags ? message.tags.split(',').map(t => t.trim()) : [];
  const newTestCase = {
    testNode: {
      testCaseID: `TC_${String(testCaseCounter).padStart(3, '0')}`,
      testCaseTitle: message.testCaseTitle || `Test_Case_${testCaseCounter}`,
      testCaseDescription: message.testCaseDescription || `This test case validates the ${message.testCaseTitle || 'workflow'}`,
      dependsOn: previousTestCaseId,
      tags,
      priority: message.priority || 'P1',
      status: 'recording',
      testCaseSteps: []
    }
  };
  currentSuite.testCases.push(newTestCase);
  saveSuite();
  console.log(`✅ Added TC: ${newTestCase.testNode.testCaseID}`);
  sendResponse({ success: true, testCaseId: newTestCase.testNode.testCaseID });
}

function handleRecordStep(message, sendResponse) {
  if (!currentSuite || currentSuite.testCases.length === 0 || !isRecording) {
    sendResponse({ success: false, error: 'Not recording' }); return;
  }
  const currentTestCase = currentSuite.testCases[currentSuite.testCases.length - 1].testNode;
  const fingerprint = createStepFingerprint(message.step);
  const isDuplicate = currentTestCase.testCaseSteps.some(s => createStepFingerprint(s) === fingerprint);
  if (isDuplicate) { console.log('⚠️ Duplicate skipped'); sendResponse({ success: true, duplicate: true }); return; }
  currentTestCase.testCaseSteps.push(message.step);
  updateLocatorsData(message.step, currentTestCase.testCaseID);
  saveSuite();
  broadcastToLocators();
  sendResponse({ success: true });
}

function handleStopRecording(message, sendResponse) {
  if (currentSuite && currentSuite.testCases.length > 0) {
    currentSuite.testCases[currentSuite.testCases.length - 1].testNode.status = 'completed';
    isRecording = false;
    saveSuite();
    console.log('⏹️ Recording STOPPED');
    chrome.tabs.query({ active: true, currentWindow: true }, (tabs) => {
      if (tabs && tabs[0]) chrome.tabs.sendMessage(tabs[0].id, { action: 'STOP_RECORDING' }).catch(() => {});
    });
    sendResponse({ success: true });
  } else {
    sendResponse({ success: false });
  }
}

function forwardToActiveTab(message, sendResponse) {
  chrome.tabs.query({ active: true, currentWindow: true }, (tabs) => {
    if (tabs && tabs[0]) {
      chrome.tabs.sendMessage(tabs[0].id, {
        action: message.action === 'HIGHLIGHT_ELEMENT_IN_PAGE' ? 'HIGHLIGHT_ELEMENT' : 'HIDE_HIGHLIGHT',
        selectors: message.selectors
      }, (response) => { sendResponse(response || { success: false }); });
    } else {
      sendResponse({ success: false });
    }
  });
}

// ============= LOCATORS DATA =============
function updateLocatorsData(step, testCaseId) {
  const stepType = Object.keys(step)[0];
  if (stepType === 'validate' || stepType === 'sleep' || stepType === 'module') return;
  const elementArray = step[stepType];
  const elementName = Object.keys(elementArray[0])[0];
  const stepData = elementArray[0][elementName];
  locatorsData[`${testCaseId}_${elementName}_${Date.now()}`] = {
    testCaseId,
    propertyName: elementName,
    value: stepData.value || '-',
    xpath: stepData._xpath,
    xpathparams: stepData.xpathparams || [],
    type: stepType,
    quality: assessXPathQuality(stepData._xpath)
  };
}

function assessXPathQuality(xpath) {
  if (!xpath) return 'bad';
  if (xpath.match(/@name=|@id=|@data-testid=|@aria-label=|@placeholder=|text\(\)=/)) return 'good';
  if (xpath.match(/@class=|@role=|contains\(@class/)) return 'medium';
  if (xpath.match(/\[\d+\]/)) return 'bad';
  return 'medium';
}

function broadcastToLocators() {
  chrome.runtime.sendMessage({ action: 'UPDATE_LOCATORS', locators: locatorsData }).catch(() => {});
}

console.log('✅ Background ready - Multiple suites + OpenAI API');