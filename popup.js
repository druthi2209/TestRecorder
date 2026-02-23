// Popup.js - NO AUTO-RESUME

document.addEventListener('DOMContentLoaded', function() {
  const startBtn         = document.getElementById('startBtn');
  const stopBtn          = document.getElementById('stopBtn');
  const addTestCaseBtn   = document.getElementById('addTestCaseBtn');
  const viewDashboardBtn  = document.getElementById('viewDashboardBtn');
  const viewDashboardBtn2 = document.getElementById('viewDashboardBtn2');
  const viewLocatorsBtn  = document.getElementById('viewLocatorsBtn');

  const suiteNameInput      = document.getElementById('suiteNameInput');
  const suiteDescInput      = document.getElementById('suiteDescInput');
  const businessProcessInput = document.getElementById('businessProcessInput');
  const firstTCInput        = document.getElementById('firstTCInput');
  const tagsInput           = document.getElementById('tagsInput');
  const prioritySelect      = document.getElementById('prioritySelect');

  const newSuiteRadio      = document.getElementById('newSuiteRadio');
  const existingSuiteRadio = document.getElementById('existingSuiteRadio');
  const newSuiteFields     = document.getElementById('newSuiteFields');
  const existingSuiteGroup = document.getElementById('existingSuiteGroup');
  const existingSuiteSelect = document.getElementById('existingSuiteSelect');

  const setupView    = document.getElementById('setupView');
  const recordingView = document.getElementById('recordingView');

  let isRecording = false;

  // Load existing suites into dropdown
  chrome.runtime.sendMessage({ action: 'GET_ALL_SUITES' }, (response) => {
    if (response && response.suites) {
      Object.values(response.suites).forEach(suite => {
        const option = document.createElement('option');
        option.value = suite.suiteName;
        option.textContent = `${suite.suiteName} (${suite.testCases.length} TCs)`;
        existingSuiteSelect.appendChild(option);
      });
    }
  });

  // Toggle between new/existing suite
  newSuiteRadio.addEventListener('change', () => {
    newSuiteFields.style.display      = 'block';
    existingSuiteGroup.style.display  = 'none';
  });

  existingSuiteRadio.addEventListener('change', () => {
    newSuiteFields.style.display      = 'none';
    existingSuiteGroup.style.display  = 'block';
  });

  // Check if ACTUALLY recording (no auto-resume)
  chrome.runtime.sendMessage({ action: 'GET_CURRENT_SUITE' }, (response) => {
    if (response && response.suite) {
      chrome.tabs.query({ active: true, currentWindow: true }, (tabs) => {
        if (tabs && tabs[0]) {
          chrome.tabs.sendMessage(tabs[0].id, {
            action: 'CHECK_RECORDING_STATE'
          }, (stateResponse) => {
            if (stateResponse && stateResponse.recording) {
              isRecording = true;
              showRecordingView();
              updateRecordingInfo();
            }
          });
        }
      });
    }
  });

  // ============= START RECORDING =============

  startBtn.addEventListener('click', function() {
    const isExistingMode = document.getElementById('existingSuiteRadio').checked;
    const mode = isExistingMode ? 'existing' : 'new';

    if (mode === 'existing') {
      const existingSuiteName = existingSuiteSelect.value;
      const testCaseTitle     = firstTCInput.value.trim();

      if (!existingSuiteName) { alert('❌ Please select an existing suite'); return; }
      if (!testCaseTitle)     { alert('❌ Please enter a test case title');   return; }

      chrome.runtime.sendMessage({ action: 'SET_CURRENT_SUITE', suiteName: existingSuiteName }, (setResponse) => {
        if (!setResponse || !setResponse.success) { alert('❌ Failed to set suite'); return; }

        chrome.runtime.sendMessage({
          action: 'ADD_NEW_TESTCASE',
          testCaseTitle: testCaseTitle,
          testCaseDescription: `This test case validates the ${testCaseTitle}`,
          tags: tagsInput.value.trim(),
          priority: prioritySelect.value
        }, (response) => {
          if (response && response.success) {
            chrome.runtime.sendMessage({ action: 'START_RECORDING' }, (startResponse) => {
              if (startResponse && startResponse.success) {
                isRecording = true;
                showRecordingView();
                updateRecordingInfo();
              } else {
                alert('❌ Failed to start recording');
              }
            });
          } else {
            alert('❌ Failed to add test case: ' + (response?.error || 'Unknown error'));
          }
        });
      });

    } else {
      const suiteName       = suiteNameInput.value.trim();
      const suiteDesc       = suiteDescInput.value.trim();
      const businessProcess = businessProcessInput.value.trim() || suiteDesc;
      const firstTC         = firstTCInput.value.trim();

      if (!suiteName)  { alert('❌ Please enter a suite name');        return; }
      if (!suiteDesc)  { alert('❌ Please enter a suite description'); return; }
      if (!firstTC)    { alert('❌ Please enter a test case title');   return; }

      chrome.runtime.sendMessage({
        action: 'CREATE_SUITE',
        suiteName, suiteDescription: suiteDesc, businessProcess,
        firstTestCaseTitle: firstTC,
        tags: tagsInput.value.trim(),
        priority: prioritySelect.value
      }, (response) => {
        if (response && response.success) {
          chrome.runtime.sendMessage({ action: 'START_RECORDING' }, (startResponse) => {
            if (startResponse && startResponse.success) {
              isRecording = true;
              showRecordingView();
              updateRecordingInfo();
            } else {
              alert('❌ Failed to start recording');
            }
          });
        } else {
          alert('❌ Failed to create suite: ' + (response?.error || 'Unknown error'));
        }
      });
    }
  });

  // ============= ADD TEST CASE =============

  addTestCaseBtn.addEventListener('click', function() {
    const modal = document.createElement('div');
    modal.style.cssText = `
      position: fixed; top: 0; left: 0; right: 0; bottom: 0;
      background: rgba(0,0,0,0.5); display: flex;
      align-items: center; justify-content: center; z-index: 10000;`;

    modal.innerHTML = `
      <div style="background:white;padding:24px;border-radius:12px;width:380px;box-shadow:0 8px 24px rgba(0,0,0,0.3)">
        <h3 style="margin:0 0 20px;color:#1e293b">Add New Test Case</h3>
        <div style="margin-bottom:14px">
          <label style="display:block;margin-bottom:6px;color:#64748b;font-size:13px">Title *</label>
          <input type="text" id="newTcTitle" placeholder="e.g., Login_Test"
                 style="width:100%;padding:10px;border:1px solid #cbd5e1;border-radius:6px;font-size:14px">
        </div>
        <div style="margin-bottom:14px">
          <label style="display:block;margin-bottom:6px;color:#64748b;font-size:13px">Description</label>
          <textarea id="newTcDescription" placeholder="What does this test validate?" rows="3"
                    style="width:100%;padding:10px;border:1px solid #cbd5e1;border-radius:6px;font-size:14px;resize:vertical"></textarea>
        </div>
        <div style="margin-bottom:14px">
          <label style="display:block;margin-bottom:6px;color:#64748b;font-size:13px">Tags (comma-separated)</label>
          <input type="text" id="newTcTags" placeholder="e.g., SmokeTest, P1"
                 style="width:100%;padding:10px;border:1px solid #cbd5e1;border-radius:6px;font-size:14px">
        </div>
        <div style="margin-bottom:20px">
          <label style="display:block;margin-bottom:6px;color:#64748b;font-size:13px">Priority</label>
          <select id="newTcPriority"
                  style="width:100%;padding:10px;border:1px solid #cbd5e1;border-radius:6px;font-size:14px">
            <option value="P1">P1 - Critical</option>
            <option value="P2">P2 - High</option>
            <option value="P3">P3 - Medium</option>
            <option value="P4">P4 - Low</option>
          </select>
        </div>
        <div style="display:flex;gap:12px;justify-content:flex-end">
          <button id="cancelTcBtn"
                  style="padding:10px 20px;border:1px solid #cbd5e1;background:white;border-radius:6px;cursor:pointer;font-size:14px">
            Cancel
          </button>
          <button id="addTcBtn"
                  style="padding:10px 20px;border:none;background:#667eea;color:white;border-radius:6px;cursor:pointer;font-size:14px;font-weight:600">
            Add Test Case
          </button>
        </div>
      </div>`;

    document.body.appendChild(modal);
    document.getElementById('newTcTitle').focus();

    document.getElementById('cancelTcBtn').addEventListener('click', () => document.body.removeChild(modal));

    document.getElementById('addTcBtn').addEventListener('click', () => {
      const title       = document.getElementById('newTcTitle').value.trim();
      const description = document.getElementById('newTcDescription').value.trim();
      const tags        = document.getElementById('newTcTags').value.trim();
      const priority    = document.getElementById('newTcPriority').value;

      if (!title) { alert('❌ Please enter a test case title'); return; }

      chrome.runtime.sendMessage({
        action: 'ADD_NEW_TESTCASE',
        testCaseTitle: title,
        testCaseDescription: description || `This test case validates the ${title}`,
        tags, priority
      }, (response) => {
        if (response && response.success) {
          document.body.removeChild(modal);
          alert(`✅ Added: ${response.testCaseId} — ${title}`);
          updateRecordingInfo();
        } else {
          alert('❌ Failed: ' + (response?.error || 'Unknown error'));
        }
      });
    });
  });

  // ============= STOP RECORDING =============

  stopBtn.addEventListener('click', function() {
    if (confirm('Stop recording and open dashboard?')) {
      chrome.runtime.sendMessage({ action: 'STOP_RECORDING' }, (response) => {
        if (response && response.success) {
          isRecording = false;
          chrome.tabs.create({ url: chrome.runtime.getURL('dashboard.html') });
          window.close();
        }
      });
    }
  });

  // ============= DASHBOARD + LOCATORS =============

  viewDashboardBtn.addEventListener('click', () => {
    chrome.tabs.create({ url: chrome.runtime.getURL('dashboard.html') });
  });

  viewDashboardBtn2.addEventListener('click', () => {
    chrome.tabs.create({ url: chrome.runtime.getURL('dashboard.html') });
  });

  viewLocatorsBtn.addEventListener('click', () => {
    chrome.tabs.create({ url: chrome.runtime.getURL('locators.html') });
  });

  // ============= VIEW HELPERS =============

  function showRecordingView() {
    setupView.style.display     = 'none';
    recordingView.style.display = 'block';
  }

  function updateRecordingInfo() {
    chrome.runtime.sendMessage({ action: 'GET_CURRENT_SUITE' }, (response) => {
      if (response && response.suite) {
        const suite = response.suite;
        document.getElementById('suiteNameDisplay').textContent = suite.suiteName;
        if (suite.testCases.length > 0) {
          const currentTC = suite.testCases[suite.testCases.length - 1].testNode;
          document.getElementById('currentTCDisplay').textContent =
            `${currentTC.testCaseID}: ${currentTC.testCaseTitle}`;
          document.getElementById('stepsCount').textContent =
            currentTC.testCaseSteps.length;
        }
      }
    });
  }

  setInterval(() => { if (isRecording) updateRecordingInfo(); }, 2000);
});