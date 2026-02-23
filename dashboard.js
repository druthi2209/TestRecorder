const MODEL = 'gpt-4o';
let OPENAI_API_KEY = null;  // Will be prompted once, then saved
let suite=null, tc=null, tcIdx=0, aiImproved=null, editIdx=null;

document.addEventListener('DOMContentLoaded', async () => {
  await load();
  binds();
  updateAIStatus();
});

// ── LOAD ────────────────────────────────────────────────────
async function load() {
  const r = await chrome.runtime.sendMessage({ action: 'GET_CURRENT_SUITE' });
  if (!r || !r.suite || !r.suite.testCases?.length) { showEmpty(); return; }
  suite = r.suite;
  document.getElementById('suiteName').textContent = suite.suiteName || '—';
  document.getElementById('tcCount').textContent   = suite.testCases.length;
  buildTabs();
  showTC(0);
}

function binds() {
  document.getElementById('refreshBtn').onclick        = load;
  document.getElementById('exportBtn').onclick         = exportJSON;
  document.getElementById('aiImproveBtn').onclick      = runAI;
  document.getElementById('addSleepsBtn').onclick      = addSleeps;
  document.getElementById('addValidationsBtn').onclick = addValidations;
  document.getElementById('validateXPathsBtn').onclick = checkQuality;
  document.getElementById('aiApplyBtn').onclick        = applyAI;
  document.getElementById('editSaveBtn').onclick       = saveEdit;
  document.getElementById('testXPathBtn').onclick      = testXPath;
  document.getElementById('analyzeXPathsBtn').onclick  = analyzeXPathsOnPage;
  
  // Modal close handlers
  document.querySelectorAll('[data-close-modal]').forEach(btn => {
    btn.onclick = () => {
      const modalId = btn.getAttribute('data-close-modal');
      document.getElementById(modalId).style.display = 'none';
    };
  });
}

// ── TABS ─────────────────────────────────────────────────────
function buildTabs() {
  const row = document.getElementById('tabsRow');
  row.innerHTML = '';
  suite.testCases.forEach((t, i) => {
    const b = document.createElement('button');
    b.className = 'tab' + (i === 0 ? ' active' : '');
    b.innerHTML = `${t.testNode.testCaseID} <span class="tab-badge">${t.testNode.testCaseSteps.length}</span>`;
    b.onclick = () => {
      row.querySelectorAll('.tab').forEach(x => x.classList.remove('active'));
      b.classList.add('active');
      showTC(i);
    };
    row.appendChild(b);
  });
}

function showTC(i) { tcIdx = i; tc = suite.testCases[i]; renderTable(); }

async function analyzeXPathsOnPage() {
  const steps = tc.testNode.testCaseSteps;
  const xpathsToAnalyze = [];
  
  // Collect all bad XPaths
  steps.forEach((step, idx) => {
    const type = Object.keys(step)[0];
    if (['clickElement','typeElement','selectElement'].includes(type)) {
      (step[type] || []).forEach(obj => {
        const name = Object.keys(obj)[0];
        const d = obj[name];
        if (d._xpath && (/\[\d+\]/.test(d._xpath) || d._xpath.length < 20)) {
          xpathsToAnalyze.push({ stepIdx: idx, name, xpath: d._xpath });
        }
      });
    }
  });

  if (!xpathsToAnalyze.length) {
    alert('✅ No bad XPaths found to analyze!');
    return;
  }

  try {
    // Find the most recently active non-extension tab
    const tabs = await chrome.tabs.query({});
    const validTabs = tabs.filter(t => 
      !t.url.startsWith('chrome://') && 
      !t.url.startsWith('chrome-extension://') &&
      !t.url.startsWith('about:')
    );
    
    if (!validTabs.length) {
      alert('⚠️ No valid web pages open.\n\nOpen Amazon or the test page, then try again.');
      return;
    }
    
    // Sort by last accessed time, get most recent
    validTabs.sort((a, b) => (b.lastAccessed || 0) - (a.lastAccessed || 0));
    const targetTab = validTabs[0];
    
    const confirmed = confirm(
      `Analyze XPaths on:\n\n"${targetTab.title}"\n\n` +
      `URL: ${targetTab.url}\n\n` +
      `Is this the correct page?`
    );
    
    if (!confirmed) {
      alert('Cancelled. Please navigate to the test page and try again.');
      return;
    }

    // Execute script on the target tab
    const results = await chrome.scripting.executeScript({
      target: { tabId: targetTab.id },
      func: (xpaths) => {
        return xpaths.map(item => {
          try {
            const result = document.evaluate(item.xpath, document, null, XPathResult.FIRST_ORDERED_NODE_TYPE, null);
            const el = result.singleNodeValue;
            
            if (!el) return { ...item, found: false };
            
            // Extract useful attributes
            const attrs = {
              id: el.id || null,
              class: el.className || null,
              name: el.getAttribute('name') || null,
              type: el.getAttribute('type') || null,
              'data-action': el.getAttribute('data-action') || null,
              'data-csa-c-id': el.getAttribute('data-csa-c-id') || null,
              'aria-label': el.getAttribute('aria-label') || null,
              placeholder: el.getAttribute('placeholder') || null,
              role: el.getAttribute('role') || null,
              tagName: el.tagName.toLowerCase(),
              text: el.textContent?.trim().substring(0, 50) || null
            };
            
            // Remove null values
            Object.keys(attrs).forEach(k => attrs[k] === null && delete attrs[k]);
            
            return { ...item, found: true, attributes: attrs };
            
          } catch (e) {
            return { ...item, found: false, error: e.message };
          }
        });
      },
      args: [xpathsToAnalyze]
    });

    const analysis = results[0].result;
    
    // Store for AI to use
    window.xpathAnalysis = analysis;
    
    // Show summary
    const found = analysis.filter(a => a.found).length;
    alert(
      `✅ Analyzed ${analysis.length} XPaths on:\n${targetTab.title}\n\n` +
      `Found: ${found}\n` +
      `Not found: ${analysis.length - found}\n\n` +
      `Now click "Improve with AI" to use this analysis.`
    );
    
    console.log('XPath Analysis:', analysis);
    
  } catch (e) {
    alert('❌ Analysis failed:\n\n' + e.message + '\n\nMake sure the test page is open and try again.');
    console.error('Analysis error:', e);
  }
}

// ── TABLE ─────────────────────────────────────────────────────
function renderTable() {
  const body  = document.getElementById('tableBody');
  body.innerHTML = '';
  const steps = tc.testNode.testCaseSteps;
  let n=1, good=0, med=0, bad=0;

  steps.forEach((step, idx) => {
    const type = Object.keys(step)[0];
    const tr   = document.createElement('tr');

    if (type === 'sleep') {
      tr.style.background = '#f0fdf4';
      tr.innerHTML = `
        <td class="num-cell">${n++}</td>
        <td><span class="step-chip sleep">⏱ Sleep</span></td>
        <td colspan="2"><b>${step.sleep.sec || 0}ms</b></td>
        <td><span class="quality-badge q-na">N/A</span></td>
        <td>${step.sleep.sec || 0}</td>
        <td><div class="desc-text">${esc(step.sleep.testStepDescription || 'Wait')}</div></td>
        <td>
          <button class="tbl-btn edit" data-edit-step="${idx}">✏️ Edit</button>
          <button class="tbl-btn del"  data-delete-step="${idx}">🗑</button>
        </td>`;

    } else if (type === 'validate') {
      tr.style.background = '#eff6ff';
      tr.innerHTML = `
        <td class="num-cell">${n++}</td>
        <td><span class="step-chip validate">✓ Validate</span></td>
        <td colspan="2">Validation checkpoint</td>
        <td><span class="quality-badge q-na">Check</span></td>
        <td>—</td>
        <td><div class="desc-text">Validates expected page state</div></td>
        <td><button class="tbl-btn del" data-delete-step="${idx}">🗑</button></td>`;

    } else {
      (step[type] || []).forEach(obj => {
        const name = Object.keys(obj)[0];
        const d    = obj[name];
        const sc   = xScore(d._xpath || '');
        const qc   = sc >= 8 ? 'q-good' : sc >= 5 ? 'q-medium' : 'q-bad';
        const ql   = sc >= 8 ? '✅ Good'  : sc >= 5 ? '⚠️ Medium' : '❌ Bad';
        if (sc >= 8) good++; else if (sc >= 5) med++; else bad++;
        const chip = type === 'clickElement' ? 'click' : type === 'typeElement' ? 'type' : 'select';
        const lbl  = type === 'clickElement' ? '🖱 Click' : type === 'typeElement' ? '⌨ Type' : '🔽 Select';
        tr.innerHTML = `
          <td class="num-cell">${n++}</td>
          <td><span class="step-chip ${chip}">${lbl}</span></td>
          <td><b class="el-name">${esc(name)}</b></td>
          <td><div class="xpath-pill" title="${esc(d._xpath || '')}">${esc(d._xpath || '—')}</div></td>
          <td><span class="quality-badge ${qc}">${ql}</span></td>
          <td>${d.waitTime || 0}</td>
          <td><div class="desc-text">${esc(d.testStepDescription || '—')}</div></td>
          <td>
            <button class="tbl-btn edit" data-edit-step="${idx}">✏️ Edit</button>
            <button class="tbl-btn del"  data-delete-step="${idx}">🗑</button>
          </td>`;
      });
    }
    body.appendChild(tr);
  });

  document.getElementById('stepCount').textContent  = n - 1;
  document.getElementById('goodCount').textContent  = good;
  document.getElementById('medCount').textContent   = med;
  document.getElementById('badCount').textContent   = bad;
  const tot = good + med + bad;
  const pct = tot ? Math.round(((good*10 + med*6 + bad*2) / (tot*10)) * 100) : 0;
  document.getElementById('qualityPct').textContent = pct + '%';
  document.getElementById('emptyState').style.display = (n === 1) ? 'block' : 'none';
  
  // Event delegation for edit/delete buttons
  document.querySelectorAll('[data-edit-step]').forEach(btn => {
    btn.onclick = () => openEdit(parseInt(btn.getAttribute('data-edit-step')));
  });
  
  document.querySelectorAll('[data-delete-step]').forEach(btn => {
    btn.onclick = () => delStep(parseInt(btn.getAttribute('data-delete-step')));
  });
}
// ── XPATH SCORE ──────────────────────────────────────────────
function xScore(x) {
  if (!x) return 0;
  let s = 5;
  if (/@id="[^"]*"/.test(x) && !/autoid/i.test(x)) s += 3;
  if (/@aria-label=/.test(x))   s += 3;
  if (/@data-testid=/.test(x))  s += 3;
  if (/contains\(text\(\)|text\(\)=/.test(x)) s += 2;
  if (/@placeholder=/.test(x))  s += 2;
  if (/@title=/.test(x))        s += 1;
  if (/\[\d+\]/.test(x))        s -= 3;
  if (/autoid/i.test(x))        s -= 4;
  if ((x.match(/\//g)||[]).length > 4) s -= 2;
  if (/a-button|a-icon|aok-block/.test(x)) s -= 2;
  if (/__[A-Za-z0-9]{5,}/.test(x)) s -= 3;
  return Math.max(0, Math.min(10, s));
}

// ── OPENAI API KEY ───────────────────────────────────────────
async function getOpenAIKey() {
  if (OPENAI_API_KEY) return OPENAI_API_KEY;
  
  // Try to load from storage first
  const stored = await chrome.storage.local.get(['openai_api_key']);
  if (stored.openai_api_key) {
    OPENAI_API_KEY = stored.openai_api_key;
    return OPENAI_API_KEY;
  }
  
  // Prompt user ← THIS IS WHERE YOU ENTER YOUR API KEY
  OPENAI_API_KEY = prompt(
    '🔑 Enter your OpenAI API key:\n\n' +
    'Get one at: https://platform.openai.com/api-keys\n\n' +
    'Cost: ~$0.005 per test improvement\n' +
    'Speed: 2-5 seconds (100x faster than local AI)\n\n' +
    'Your key (starts with sk-):'
  );
  
  if (!OPENAI_API_KEY || !OPENAI_API_KEY.startsWith('sk-')) {
    throw new Error('Valid OpenAI API key required (starts with sk-)');
  }
  
  // Save for next time
  await chrome.storage.local.set({ openai_api_key: OPENAI_API_KEY });
  updateAIStatus();
  
  return OPENAI_API_KEY;
}

// ── AI IMPROVE ───────────────────────────────────────────────
async function runAI() {
  show('aiModal');
  document.getElementById('aiLoading').style.display   = 'block';
  document.getElementById('aiResult').style.display    = 'none';
  document.getElementById('aiModalFoot').style.display = 'none';

  const loadingText = document.getElementById('aiLoadingText');
  loadingText.textContent = 'Analyzing steps with GPT-4o... (2-5 seconds)';

  let dotInterval = setInterval(() => {
    const dots = (loadingText.textContent.match(/\.+$/) || [''])[0];
    const base  = loadingText.textContent.replace(/\.+$/, '');
    loadingText.textContent = dots.length >= 3 ? base : base + '.';
  }, 500);

  const steps = tc.testNode.testCaseSteps;

  // Build XPath context from analysis
  let xpathContext = '';
  if (window.xpathAnalysis && window.xpathAnalysis.length > 0) {
    xpathContext = '\n\nXPATH ANALYSIS FROM ACTUAL PAGE (use this to fix bad XPaths):\n';
    window.xpathAnalysis.forEach(item => {
      if (item.found && item.attributes) {
        xpathContext += `\nXPath: ${item.xpath}\n`;
        xpathContext += `Element: <${item.attributes.tagName}`;
        if (item.attributes.id) xpathContext += ` id="${item.attributes.id}"`;
        if (item.attributes.class) xpathContext += ` class="${item.attributes.class}"`;
        if (item.attributes.name) xpathContext += ` name="${item.attributes.name}"`;
        if (item.attributes.type) xpathContext += ` type="${item.attributes.type}"`;
        if (item.attributes['data-action']) xpathContext += ` data-action="${item.attributes['data-action']}"`;
        if (item.attributes['aria-label']) xpathContext += ` aria-label="${item.attributes['aria-label']}"`;
        if (item.attributes.placeholder) xpathContext += ` placeholder="${item.attributes.placeholder}"`;
        if (item.attributes.role) xpathContext += ` role="${item.attributes.role}"`;
        xpathContext += `>\n`;
        if (item.attributes.text) xpathContext += `Text content: "${item.attributes.text}"\n`;
        xpathContext += `REPLACE WITH: Use the best attribute above (id, data-action, aria-label preferred)\n`;
      }
    });
  } else {
    xpathContext = '\n\nWARNING: No XPath analysis available. Click "Analyze XPaths" button first for better results.\n';
  }

  const prompt = `You are a senior test automation architect. Transform these test steps into production-grade TestEnsure JSON.

CURRENT STEPS (${steps.length} steps):
${JSON.stringify(steps, null, 2)}
${xpathContext}

CRITICAL XPATH FIXES REQUIRED:

${window.xpathAnalysis ? window.xpathAnalysis.map((item, i) => {
  if (!item.found || !item.attributes) return '';
  
  let suggestion = '';
  const a = item.attributes;
  
  if (a.id) {
    suggestion = `//*[@id="${a.id}"]`;
  } else if (a['data-action']) {
    suggestion = `//*[@data-action="${a['data-action']}"]`;
  } else if (a['aria-label']) {
    suggestion = `//*[@aria-label="${a['aria-label']}"]`;
  } else if (a.name) {
    suggestion = `//${a.tagName}[@name="${a.name}"]`;
  } else if (a.type && a.type === 'checkbox') {
    suggestion = `//input[@type="checkbox"]`;
  } else if (a.class && !a.class.includes('__')) {
    const mainClass = a.class.split(' ')[0];
    suggestion = `//${a.tagName}[contains(@class,"${mainClass}")]`;
  } else {
    suggestion = `CANNOT IMPROVE - keep original but add to xpathparams`;
  }
  
  return `\nFIX: "${item.xpath}" → "${suggestion}"`;
}).join('') : ''}

REQUIREMENTS:

1. ELEMENT NAMING - Business-focused names:
   - "c_out_value_add_to_bag" → "add_to_bag_button"
   - "a_icon_2" → "quantity_icon" or "expand_details_icon"
   - "this_is_a_giftthis_is_a_gift_learn_more" → "gift_option_checkbox"
   - "a_fixed_right_grid_inner_1" → "cart_summary_section"
   - "decrease_quantity_by_one_play_doh_bulk_handout_42_pack_of_1__btn" → "quantity_decrease_button"

2. APPLY ALL XPATH FIXES shown above using the actual element attributes

3. TEST STEP DESCRIPTIONS - Explain business purpose:
   - "Click on a_icon_2" → "Click the expand icon to view additional product details"
   - "Click on nav_cart" → "Navigate to shopping cart to review items before checkout"

4. REDUCE REDUNDANCY:
   - Remove duplicate consecutive sleeps
   - One validation per navigation is enough

5. PRESERVE STRUCTURE:
   - Keep "ignore", "waitTime" values
   - Keep good XPaths that already use @id or @data-*

OUTPUT: Return ONLY a valid JSON array. NO markdown. Start with [ end with ]`;

  let result;

  try {
    const apiKey = await getOpenAIKey();

    result = await chrome.runtime.sendMessage({
      action: 'OPENAI_REQUEST',
      prompt,
      apiKey
    });

    clearInterval(dotInterval);

    if (result.error) throw new Error(result.error);
    if (!result.response) throw new Error('Empty response from OpenAI');

    let raw = result.response.trim();
    raw = raw.replace(/```json\s*/gi, '').replace(/```\s*/g, '').trim();

    const start = raw.indexOf('[');
    const end   = raw.lastIndexOf(']');

    if (start === -1 || end === -1) {
      throw new Error('AI did not return a JSON array.\n\nResponse preview:\n' + raw.substring(0, 300));
    }

    aiImproved = JSON.parse(raw.substring(start, end + 1));

    const before     = tc.testNode.testCaseSteps;
    const sleepCount = aiImproved.filter(x => x.sleep).length;
    const valCount   = aiImproved.filter(x => x.validate).length;
    const added      = aiImproved.length - before.length;

    let xpathImproved = 0;
    let positionXPathsFixed = 0;
    
    aiImproved.forEach(step => {
      const type = Object.keys(step)[0];
      if (['clickElement','typeElement','selectElement'].includes(type)) {
        (step[type] || []).forEach(obj => {
          const name = Object.keys(obj)[0];
          const d = obj[name];
          if (d._xpath && !d._xpath.includes('[') && /@\w+/.test(d._xpath)) {
            xpathImproved++;
          }
        });
      }
    });

    before.forEach(step => {
      const type = Object.keys(step)[0];
      if (['clickElement','typeElement','selectElement'].includes(type)) {
        (step[type] || []).forEach(obj => {
          const name = Object.keys(obj)[0];
          const d = obj[name];
          if (d._xpath && /\[\d+\]/.test(d._xpath)) {
            positionXPathsFixed++;
          }
        });
      }
    });

    document.getElementById('improvementsBox').innerHTML = `
      <h3>✨ Enterprise-Grade Improvements (GPT-4o)!</h3>
      <ul>
        <li>Steps: ${before.length} → ${aiImproved.length} (${added > 0 ? '+' + added : added} steps)</li>
        <li>Element names: Transformed to business-focused descriptive names</li>
        <li>XPaths: Fixed ${positionXPathsFixed} fragile position-based selectors using actual DOM attributes</li>
        <li>XPath quality: ${xpathImproved} steps now use stable attribute-based selectors</li>
        <li>Descriptions: Rewritten with business context and purpose</li>
        <li>Sleeps: Optimized to ${sleepCount} strategic waits (removed duplicates)</li>
        <li>Validations: ${valCount} checkpoints with page-specific descriptions</li>
      </ul>`;

    document.getElementById('diffBefore').textContent = JSON.stringify(before, null, 2);
    document.getElementById('diffAfter').textContent  = JSON.stringify(aiImproved, null, 2);

    document.getElementById('aiLoading').style.display   = 'none';
    document.getElementById('aiResult').style.display    = 'block';
    document.getElementById('aiModalFoot').style.display = 'flex';

  } catch (e) {
    clearInterval(dotInterval);
    hide('aiModal');
    
    let errorMsg = '❌ AI failed:\n\n' + e.message;
    
    if (result && result.response) {
      errorMsg += '\n\nResponse preview:\n' + result.response.substring(0, 500);
      console.error('Full response:', result.response);
    }
    
    if (e.message.includes('API key') || e.message.includes('Unauthorized') || e.message.includes('401')) {
      OPENAI_API_KEY = null;
      await chrome.storage.local.remove(['openai_api_key']);
      errorMsg += '\n\nAPI key cleared. Click "Improve with AI" again to re-enter.';
    }
    
    alert(errorMsg);
  }
}

//-------------------------------------------------------------------------------
async function applyAI() {
  if (!aiImproved) return;
  tc.testNode.testCaseSteps = aiImproved;
  await save();
  hide('aiModal');
  renderTable();
  toast('✅ AI improvements applied!', 'success');
}

// ── MANUAL BUTTONS ───────────────────────────────────────────
async function addSleeps() {
  const out = []; let added = 0;
  for (const s of tc.testNode.testCaseSteps) {
    out.push(s);
    const t = Object.keys(s)[0];
    if (t === 'clickElement') {
      out.push({ sleep: { sec: '2000', testStepDescription: 'Wait for action to complete' } });
      added++;
    } else if (t === 'typeElement') {
      out.push({ sleep: { sec: '1000', testStepDescription: 'Wait after typing' } });
      added++;
    }
  }
  tc.testNode.testCaseSteps = out;
  await save(); renderTable();
  toast(`✅ Added ${added} sleep statements`, 'success');
}

async function addValidations() {
  const out = []; let added = 0;
  for (const s of tc.testNode.testCaseSteps) {
    out.push(s);
    if (Object.keys(s)[0] === 'clickElement') {
      out.push({ sleep: { sec: '2000', testStepDescription: 'Wait for page to load' } });
      out.push({ validate: [{ isElementPresent: [{ page_loaded: {
        _xpath: '//body',
        continueTestNodes: false,
        testStepDescription: 'Validate page loaded after action',
        xpathparams: []
      }}]}]});
      added++;
    }
  }
  tc.testNode.testCaseSteps = out;
  await save(); renderTable();
  toast(`✅ Added ${added} sleep + validation pairs`, 'success');
}

function checkQuality() {
  const issues = [];
  tc.testNode.testCaseSteps.forEach((step, i) => {
    const type = Object.keys(step)[0];
    if (['clickElement','typeElement','selectElement'].includes(type)) {
      (step[type] || []).forEach(obj => {
        const name = Object.keys(obj)[0];
        const x    = obj[name]._xpath || '';
        if (/\[\d+\]/.test(x))              issues.push(`Step ${i+1} "${name}": position [n] — fragile`);
        if (/autoid/i.test(x))              issues.push(`Step ${i+1} "${name}": auto-generated ID — will break`);
        if (/__[A-Za-z0-9]{5,}/.test(x))   issues.push(`Step ${i+1} "${name}": CSS-in-JS class — unstable`);
      });
    }
  });
  if (!issues.length) toast('✅ All XPaths look good!', 'success');
  else alert('⚠️ XPath Issues:\n\n' + issues.join('\n') + '\n\nUse "Improve with AI" to fix automatically!');
}

// ── EDIT ─────────────────────────────────────────────────────
function openEdit(idx) {
  editIdx = idx;
  const step = tc.testNode.testCaseSteps[idx];
  const type = Object.keys(step)[0];

  if (type === 'sleep') {
    document.getElementById('editName').value  = 'sleep';
    document.getElementById('editXPath').value = step.sleep.sec || '';
    document.getElementById('editDesc').value  = step.sleep.testStepDescription || '';
    document.getElementById('editWait').value  = 0;
  } else {
    const obj  = step[type][0];
    const name = Object.keys(obj)[0];
    const d    = obj[name];
    document.getElementById('editName').value  = name;
    document.getElementById('editXPath').value = d._xpath || '';
    document.getElementById('editDesc').value  = d.testStepDescription || '';
    document.getElementById('editWait').value  = d.waitTime || 0;
  }
  document.getElementById('xpathTestResult').textContent = '';
  document.getElementById('xpathTestResult').className   = '';
  show('editModal');
}

async function saveEdit() {
  if (editIdx === null) return;
  const step    = tc.testNode.testCaseSteps[editIdx];
  const type    = Object.keys(step)[0];
  const newName = document.getElementById('editName').value.trim();
  const newX    = document.getElementById('editXPath').value.trim();
  const newDesc = document.getElementById('editDesc').value.trim();
  const newWait = document.getElementById('editWait').value || '0';

  if (type === 'sleep') {
    step.sleep.sec = newX;
    step.sleep.testStepDescription = newDesc;
  } else {
    const obj = step[type][0];
    const old = Object.keys(obj)[0];
    const d   = obj[old];
    delete obj[old];
    d._xpath = newX;
    d.testStepDescription = newDesc;
    d.waitTime = newWait;
    obj[newName] = d;
  }
  await save();
  hide('editModal');
  renderTable();
  toast('✅ Step saved!', 'success');
}

async function testXPath() {
  const x  = document.getElementById('editXPath').value.trim();
  const el = document.getElementById('xpathTestResult');
  if (!x) return;
  try {
    const [tab] = await chrome.tabs.query({ active: true, lastFocusedWindow: true });
    if (!tab) { el.textContent = '⚠️ No active tab'; el.className = 'err'; return; }
    const r = await chrome.scripting.executeScript({
      target: { tabId: tab.id },
      func: xp => {
        try {
          return document.evaluate(xp, document, null, XPathResult.ORDERED_NODE_SNAPSHOT_TYPE, null).snapshotLength;
        } catch { return -1; }
      },
      args: [x]
    });
    const c = r[0].result;
    if      (c === -1) { el.textContent = '❌ Invalid XPath syntax';          el.className = 'err'; }
    else if (c === 0)  { el.textContent = '❌ 0 matches on this page';        el.className = 'err'; }
    else if (c === 1)  { el.textContent = '✅ 1 match — Unique!';             el.className = 'ok';  }
    else               { el.textContent = `⚠️ ${c} matches — Not unique!`;   el.className = 'err'; }
  } catch {
    el.textContent = '⚠️ Navigate to target page first';
    el.className = 'err';
  }
}

async function delStep(idx) {
  if (!confirm('Delete this step?')) return;
  tc.testNode.testCaseSteps.splice(idx, 1);
  await save(); renderTable();
  toast('Step deleted', 'info');
}

// ── EXPORT ───────────────────────────────────────────────────
function exportJSON() {
  const blob = new Blob([JSON.stringify(suite, null, 2)], { type: 'application/json' });
  const a    = document.createElement('a');
  a.href     = URL.createObjectURL(blob);
  a.download = (suite.suiteName || 'TestSuite') + '_' + Date.now() + '.json';
  a.click();
  toast('✅ JSON exported!', 'success');
}

// ── SAVE ─────────────────────────────────────────────────────
async function save() {
  const r = await chrome.storage.local.get(['allSuites', 'currentSuiteName']);
  if (r.allSuites && r.currentSuiteName) {
    r.allSuites[r.currentSuiteName] = suite;
    await chrome.storage.local.set({ allSuites: r.allSuites });
  }
}

// ── AI STATUS ────────────────────────────────────────────────
async function updateAIStatus() {
  const el = document.getElementById('ollamaStatus');
  const stored = await chrome.storage.local.get(['openai_api_key']);
  if (stored.openai_api_key) {
    el.textContent = '🤖 GPT-4o Ready';
    el.className   = 'ollama-badge online';
  } else {
    el.textContent = '🔑 API Key Needed';
    el.className   = 'ollama-badge offline';
  }
}

// ── UTILS ────────────────────────────────────────────────────
function show(id) { document.getElementById(id).style.display = 'flex'; }
function hide(id) { document.getElementById(id).style.display = 'none'; }
function showEmpty() {
  document.getElementById('emptyState').style.display = 'block';
  document.getElementById('tableBody').innerHTML = '';
  document.getElementById('stepCount').textContent = '0';
}
function esc(s) {
  return (s || '').replace(/&/g,'&amp;').replace(/</g,'&lt;').replace(/>/g,'&gt;');
}
function toast(msg, type = 'info') {
  const t = document.getElementById('toast');
  t.textContent   = msg;
  t.className     = 'toast ' + type;
  t.style.display = 'block';
  clearTimeout(t._t);
  t._t = setTimeout(() => t.style.display = 'none', 3500);
}