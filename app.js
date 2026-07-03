/**
 * DataPure – app.js
 * Full data cleaning & structural validation engine
 */

'use strict';

// ===================================================
// STATE
// ===================================================
const State = {
  raw: [],           // original parsed rows
  headers: [],       // column names
  working: [],       // current working copy (after cleaning)
  columnTypes: {},   // inferred type per column
  issues: [],        // issue log entries
  actionsTaken: [],  // cleaning actions log
  activeFilter: 'all',
  searchQuery: '',
  cleaned: false,
};

// ===================================================
// SAMPLE DATASET
// ===================================================
const SAMPLE_CSV = `id,name,email,phone,age,city,salary,join_date,department
1,Alice Johnson,alice@example.com,+1-555-0101,28,New York,75000,2021-03-15,Engineering
2,Bob Smith,BOB.SMITH@EXAMPLE.COM,5550102,35,Los Angeles,92000,2020-11-01,Marketing
3,alice johnson,alice@example.com,+1-555-0101,28,New York,75000,2021-03-15,Engineering
4,Carol  White,carol.white@example,+1-555-0103,29,Chicago,68500,15/06/2019,Engineering
5,David Brown,,5550104,forty-two,Houston,,2022-01-20,Sales
6,Eva Martinez,eva@example.com,+1-555-0105,31,Phoenix,81000,2022-07-08,HR
7,Frank Lee,frank.lee@example.com,555 0106,26,Philadelphia,,2023-02-14,Engineering
8,Grace Kim,grace@example.com,+1-555-0107,33,San Antonio,77500,2021-09-30,Marketing
9,   ,henry@example.com,+1-555-0108,,San Diego,63000,2020-05-12,Sales
10,Iris Chen,iris@,+1-555-0109,27,Dallas,71000,2022-12-01,HR
11,Bob Smith,BOB.SMITH@EXAMPLE.COM,5550102,35,Los Angeles,92000,2020-11-01,Marketing
12,Jack Taylor,jack.taylor@example.com,+1-555-0110,45,San Jose,110000,2019-08-19,Engineering
13,Karen Davis,karen@example.com,+1.555.0111,38,,88000,03-Apr-2018,Management
14,Leo Wilson,leo.wilson@example.com,+1-555-0112,30,Jacksonville,76000,2021-06-25,Engineering
15,Maria Garcia,,+1-555-0113,25,Austin,59000,2023-05-10,Sales
16,Nick Robinson,nick@example.com,555-014,-5,Columbus,67000,2022-09-18,HR
17,Olivia Clark,olivia@example.com,+1-555-0115,29,Charlotte,72000,2023-01-07,Marketing
18,Paul Wright,paul@example.com,+1-555-0116,52,Fort Worth,95000,2018-04-22,Management
19,Quinn Adams,,+1-555-0117,34,Indianapolis,69500,2021-11-15,Sales
20,Rachel Baker,rachel@example.com,+1-555-0118,41,Columbus,83000,31-12-2019,HR`;

// ===================================================
// UTILITIES
// ===================================================
function $(id) { return document.getElementById(id); }

function toast(msg, type = 'info', duration = 3500) {
  const icons = { success: '✅', warning: '⚠️', danger: '❌', info: '💡' };
  const el = document.createElement('div');
  el.className = `toast ${type}`;
  el.innerHTML = `<span class="toast-icon">${icons[type]}</span><span class="toast-msg">${msg}</span>`;
  $('toast-container').appendChild(el);
  setTimeout(() => {
    el.style.animation = 'toastOut 0.3s ease forwards';
    setTimeout(() => el.remove(), 300);
  }, duration);
}

function showProgress(msg, pct) {
  $('progress-overlay').classList.remove('hidden');
  $('progress-message').textContent = msg;
  $('progress-bar').style.width = pct + '%';
}
function hideProgress() {
  $('progress-overlay').classList.add('hidden');
}

function deepClone(arr) {
  return arr.map(row => ({ ...row }));
}

function setStatusDot(state) {
  const dot = document.querySelector('.status-dot');
  dot.className = 'status-dot ' + state;
  const status = $('sidebar-status');
  const label = status.querySelector('span');
  const msgs = {
    idle: 'No data loaded',
    active: 'Data loaded',
    processing: 'Processing…'
  };
  label.textContent = msgs[state] || state;
}

// ===================================================
// CSV PARSER
// ===================================================
function parseCSV(text, delimiter = 'auto', hasHeader = true) {
  if (!text.trim()) throw new Error('No data provided.');

  // Auto-detect delimiter
  if (delimiter === 'auto') {
    const firstLine = text.split('\n')[0];
    const counts = {
      ',': (firstLine.match(/,/g) || []).length,
      ';': (firstLine.match(/;/g) || []).length,
      '\t': (firstLine.match(/\t/g) || []).length,
      '|': (firstLine.match(/\|/g) || []).length,
    };
    delimiter = Object.keys(counts).reduce((a, b) => counts[a] > counts[b] ? a : b);
  }

  const lines = text.trim().split(/\r?\n/);
  if (lines.length < 2) throw new Error('Need at least 2 rows (header + data).');

  // Parse a single line respecting quoted fields
  function parseLine(line) {
    const result = [];
    let cur = ''; let inQuote = false;
    for (let i = 0; i < line.length; i++) {
      const ch = line[i];
      if (ch === '"') {
        if (inQuote && line[i + 1] === '"') { cur += '"'; i++; }
        else inQuote = !inQuote;
      } else if (ch === delimiter && !inQuote) {
        result.push(cur); cur = '';
      } else {
        cur += ch;
      }
    }
    result.push(cur);
    return result;
  }

  let headers, dataLines;
  if (hasHeader) {
    headers = parseLine(lines[0]).map(h => h.trim());
    dataLines = lines.slice(1);
  } else {
    const firstRow = parseLine(lines[0]);
    headers = firstRow.map((_, i) => `Column ${i + 1}`);
    dataLines = lines;
  }

  const rows = [];
  for (let i = 0; i < dataLines.length; i++) {
    const line = dataLines[i].trim();
    if (!line) continue;
    const vals = parseLine(line);
    const row = { _rowIndex: i + (hasHeader ? 2 : 1) };
    headers.forEach((h, j) => {
      row[h] = vals[j] !== undefined ? vals[j] : '';
    });
    rows.push(row);
  }

  return { headers, rows };
}

// ===================================================
// TYPE INFERENCE
// ===================================================
function inferTypes(headers, rows) {
  const types = {};
  for (const h of headers) {
    const sample = rows.slice(0, 50).map(r => (r[h] || '').trim()).filter(Boolean);
    if (sample.length === 0) { types[h] = 'string'; continue; }

    const numericCount = sample.filter(v => !isNaN(Number(v))).length;
    const emailCount   = sample.filter(v => /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(v)).length;
    const dateCount    = sample.filter(v => !isNaN(Date.parse(v)) && /\d/.test(v)).length;
    const phoneCount   = sample.filter(v => /^[\d\s\-\+\(\)\.]{7,15}$/.test(v.replace(/\s/g,''))).length;

    const n = sample.length;
    if (numericCount / n > 0.75) types[h] = 'number';
    else if (emailCount / n > 0.5) types[h] = 'email';
    else if (dateCount / n > 0.5)  types[h] = 'date';
    else if (phoneCount / n > 0.5) types[h] = 'phone';
    else types[h] = 'string';
  }
  return types;
}

// ===================================================
// ANALYSIS – identify row issues
// ===================================================
function analyseRows(rows, headers, options = {}) {
  const { trimWhitespace = true, flagInvalidEmail = true, flagInvalidNumeric = true } = options;

  // Step 1: Build row signatures for duplicate detection
  const signatures = {};
  for (const row of rows) {
    const sig = headers.map(h => {
      let v = row[h] || '';
      if (trimWhitespace) v = v.trim();
      if (options.caseInsensitive) v = v.toLowerCase();
      return v;
    }).join('\x00');
    if (!signatures[sig]) signatures[sig] = [];
    signatures[sig].push(row._rowIndex);
  }

  // Step 2: Tag each row
  for (const row of rows) {
    row._issues = [];
    const sig = headers.map(h => {
      let v = row[h] || '';
      if (trimWhitespace) v = v.trim();
      if (options.caseInsensitive) v = v.toLowerCase();
      return v;
    }).join('\x00');

    if (signatures[sig] && signatures[sig].length > 1 && signatures[sig][0] !== row._rowIndex) {
      row._issues.push('duplicate');
    }

    const missingCols = [];
    for (const h of headers) {
      const v = trimWhitespace ? (row[h] || '').trim() : (row[h] || '');
      if (v === '') missingCols.push(h);
    }
    if (missingCols.length > 0) {
      row._issues.push('missing');
      row._missingCols = missingCols;
    }

    const invalidCols = [];
    for (const h of headers) {
      const v = (row[h] || '').trim();
      const type = State.columnTypes[h];
      if (type === 'email' && v && flagInvalidEmail && !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(v)) {
        invalidCols.push(h);
      }
      if (type === 'number' && v && flagInvalidNumeric && isNaN(Number(v))) {
        invalidCols.push(h);
      }
    }
    if (invalidCols.length > 0) {
      row._issues.push('invalid');
      row._invalidCols = invalidCols;
    }

    if (row._issues.length === 0) row._issues.push('clean');
  }

  return rows;
}

// ===================================================
// STATS COMPUTATION
// ===================================================
function computeStats(rows) {
  const total = rows.length;
  const dupes   = rows.filter(r => r._issues.includes('duplicate')).length;
  const missing = rows.filter(r => r._issues.includes('missing')).length;
  const invalid = rows.filter(r => r._issues.includes('invalid')).length;
  const clean   = rows.filter(r => r._issues.length === 1 && r._issues[0] === 'clean').length;
  return { total, dupes, missing, invalid, clean };
}

function updateStatPills(stats) {
  $('stat-rows').textContent   = stats.total;
  $('stat-dupes').textContent  = stats.dupes;
  $('stat-missing').textContent = stats.missing;
  $('stat-clean').textContent  = stats.clean;
}

// ===================================================
// TABLE RENDER
// ===================================================
function renderTable(rows, headers) {
  const container = $('table-container');
  if (!rows || rows.length === 0) {
    container.innerHTML = '<div class="table-placeholder"><p>No rows match the current filter.</p></div>';
    $('table-row-count').textContent = '0 rows';
    return;
  }

  // Apply filter
  let filtered = rows;
  const f = State.activeFilter;
  if (f !== 'all') {
    filtered = rows.filter(r => r._issues && r._issues.includes(f));
  }

  // Apply search
  const q = State.searchQuery.toLowerCase();
  if (q) {
    filtered = filtered.filter(row =>
      headers.some(h => (row[h] || '').toLowerCase().includes(q))
    );
  }

  $('table-row-count').textContent = `${filtered.length.toLocaleString()} / ${rows.length.toLocaleString()} rows`;

  // Limit to 500 rows for performance
  const visible = filtered.slice(0, 500);

  let html = `<table class="data-table"><thead><tr>
    <th class="row-num">#</th>
    <th>Status</th>
    ${headers.map(h => `<th title="${h}">${h}</th>`).join('')}
  </tr></thead><tbody>`;

  for (const row of visible) {
    const issues = row._issues || ['clean'];
    const missingCols  = row._missingCols  || [];
    const invalidCols  = row._invalidCols  || [];

    let rowClass = '';
    if (issues.includes('duplicate')) rowClass = 'row-duplicate';
    else if (issues.includes('missing')) rowClass = 'row-missing';
    else if (issues.includes('invalid')) rowClass = 'row-invalid';
    else rowClass = 'row-clean';

    const badges = issues.map(iss => {
      if (iss === 'clean') return `<span class="row-badge badge-clean">✓ Clean</span>`;
      if (iss === 'duplicate') return `<span class="row-badge badge-duplicate">⊘ Dup</span>`;
      if (iss === 'missing')   return `<span class="row-badge badge-missing">⚠ Miss</span>`;
      if (iss === 'invalid')   return `<span class="row-badge badge-invalid">⊗ Invalid</span>`;
      if (iss === 'fixed')     return `<span class="row-badge badge-fixed">✦ Fixed</span>`;
      return '';
    }).join(' ');

    const cells = headers.map(h => {
      let val = (row[h] === undefined || row[h] === null) ? '' : String(row[h]);
      let cls = '';
      if (missingCols.includes(h) && val.trim() === '') {
        val = '∅ empty'; cls = 'cell-missing';
      } else if (invalidCols.includes(h)) {
        cls = 'cell-invalid';
      }
      const escaped = val.replace(/</g,'&lt;').replace(/>/g,'&gt;');
      return `<td class="${cls}" title="${escaped}">${escaped || '<span style="color:var(--text-muted)">–</span>'}</td>`;
    }).join('');

    html += `<tr class="${rowClass}">
      <td class="row-num">${row._rowIndex}</td>
      <td style="white-space:nowrap">${badges}</td>
      ${cells}
    </tr>`;
  }

  html += '</tbody></table>';
  if (filtered.length > 500) {
    html += `<div style="padding:10px 16px;font-size:0.75rem;color:var(--text-muted)">Showing first 500 of ${filtered.length.toLocaleString()} matching rows.</div>`;
  }

  container.innerHTML = html;
}

// ===================================================
// COLUMN ANALYSIS REPORT
// ===================================================
function renderColumnAnalysis(headers, rows) {
  const container = $('col-analysis-table');
  if (!rows.length) return;

  let html = `<table class="col-table"><thead><tr>
    <th>Column</th><th>Type</th><th>Completeness</th>
    <th>Unique</th><th>Missing</th><th>Invalid</th><th>Sample Values</th>
  </tr></thead><tbody>`;

  for (const h of headers) {
    const vals = rows.map(r => (r[h] || '').trim());
    const nonEmpty = vals.filter(Boolean);
    const unique = new Set(vals).size;
    const missing = vals.length - nonEmpty.length;
    const pct = Math.round((nonEmpty.length / vals.length) * 100);
    const type = State.columnTypes[h] || 'string';

    let invalidCount = 0;
    if (type === 'email') invalidCount = nonEmpty.filter(v => !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(v)).length;
    if (type === 'number') invalidCount = nonEmpty.filter(v => isNaN(Number(v))).length;

    const samples = [...new Set(nonEmpty)].slice(0, 3).map(v => `<code>${v.slice(0,18)}</code>`).join(', ');
    const fillColor = pct >= 90 ? '#4ade80' : pct >= 70 ? '#f59e0b' : '#f87171';

    html += `<tr>
      <td><strong>${h}</strong></td>
      <td><span class="type-badge">${type}</span></td>
      <td>
        <div style="display:flex;align-items:center;gap:8px">
          <div class="completeness-bar">
            <div class="completeness-fill" style="width:${pct}%;background:${fillColor}"></div>
          </div>
          <span style="color:${fillColor};font-weight:700;font-size:0.75rem">${pct}%</span>
        </div>
      </td>
      <td>${unique.toLocaleString()}</td>
      <td style="color:${missing>0?'var(--danger)':'var(--success)'}">${missing}</td>
      <td style="color:${invalidCount>0?'var(--info)':'var(--success)'}">${invalidCount}</td>
      <td style="color:var(--text-muted);font-size:0.75rem">${samples || '–'}</td>
    </tr>`;
  }

  html += '</tbody></table>';
  container.innerHTML = html;
}

// ===================================================
// QUALITY SCORE
// ===================================================
function computeQualityScore(rows, headers) {
  const n = rows.length;
  if (!n) return { score: 0, completeness: 0, uniqueness: 0, validity: 0, consistency: 0 };

  // Completeness: % of cells that are non-empty
  const totalCells = n * headers.length;
  const filledCells = rows.reduce((sum, row) =>
    sum + headers.filter(h => (row[h] || '').trim() !== '').length, 0);
  const completeness = Math.round((filledCells / totalCells) * 100);

  // Uniqueness: % of rows that are not duplicates
  const dupes = rows.filter(r => r._issues && r._issues.includes('duplicate')).length;
  const uniqueness = Math.round(((n - dupes) / n) * 100);

  // Validity: % of rows without invalid values
  const invalids = rows.filter(r => r._issues && r._issues.includes('invalid')).length;
  const validity = Math.round(((n - invalids) / n) * 100);

  // Consistency: heuristic – rows that are fully clean
  const clean = rows.filter(r => r._issues && r._issues.length === 1 && r._issues[0] === 'clean').length;
  const consistency = Math.round((clean / n) * 100);

  const score = Math.round((completeness + uniqueness + validity + consistency) / 4);
  return { score, completeness, uniqueness, validity, consistency };
}

function updateQualityGauge(q) {
  const circumference = 314;
  const offset = circumference - (q.score / 100) * circumference;
  $('gauge-ring').style.strokeDashoffset = offset;
  $('gauge-pct').textContent = q.score + '%';

  const color = q.score >= 80 ? '#4ade80' : q.score >= 60 ? '#f59e0b' : '#f87171';
  $('gauge-ring').setAttribute('stroke', color);
  $('gauge-pct').setAttribute('fill', color);

  $('qb-completeness').textContent  = q.completeness + '%';
  $('qb-uniqueness').textContent    = q.uniqueness + '%';
  $('qb-validity').textContent      = q.validity + '%';
  $('qb-consistency').textContent   = q.consistency + '%';
}

function updateOverviewStats(stats) {
  $('ov-total').textContent   = stats.total.toLocaleString();
  $('ov-cols').textContent    = State.headers.length;
  $('ov-dupes').textContent   = stats.dupes.toLocaleString();
  $('ov-missing').textContent = stats.missing.toLocaleString();
  $('ov-invalid').textContent = stats.invalid.toLocaleString();
  $('ov-clean').textContent   = stats.clean.toLocaleString();
}

// ===================================================
// ISSUE LOG
// ===================================================
function buildIssueLog(rows, headers) {
  const log = [];

  const dupeRows = rows.filter(r => r._issues.includes('duplicate'));
  if (dupeRows.length) {
    log.push({ type: 'warning', msg: `${dupeRows.length} duplicate row${dupeRows.length>1?'s':''} detected (rows: ${dupeRows.map(r=>r._rowIndex).slice(0,5).join(', ')}${dupeRows.length>5?'…':''})` });
  }

  const missingRows = rows.filter(r => r._issues.includes('missing'));
  if (missingRows.length) {
    const missingMap = {};
    for (const row of missingRows) {
      for (const col of (row._missingCols || [])) {
        missingMap[col] = (missingMap[col] || 0) + 1;
      }
    }
    for (const [col, cnt] of Object.entries(missingMap)) {
      log.push({ type: 'danger', msg: `Column "${col}": ${cnt} missing value${cnt>1?'s':''}` });
    }
  }

  const invalidRows = rows.filter(r => r._issues.includes('invalid'));
  if (invalidRows.length) {
    const invMap = {};
    for (const row of invalidRows) {
      for (const col of (row._invalidCols || [])) {
        invMap[col] = (invMap[col] || 0) + 1;
      }
    }
    for (const [col, cnt] of Object.entries(invMap)) {
      const type = State.columnTypes[col] || 'unknown';
      log.push({ type: 'info', msg: `Column "${col}" (${type}): ${cnt} invalid value${cnt>1?'s':''}` });
    }
  }

  if (!log.length) {
    log.push({ type: 'success', msg: 'No issues detected — data looks clean! ✅' });
  }

  State.issues = log;
  renderIssueLog();
}

function renderIssueLog() {
  const list = $('issue-list');
  if (!State.issues.length) {
    list.innerHTML = '<p class="issue-empty">Run the cleaning pipeline to see issues detected.</p>';
    return;
  }
  list.innerHTML = State.issues.map(issue =>
    `<div class="issue-item ${issue.type}">
      <span class="issue-dot"></span>
      <span>${issue.msg}</span>
    </div>`
  ).join('');
}

// ===================================================
// COLUMN CHECKBOXES (for deduplicate-by)
// ===================================================
function renderDupColCheckboxes() {
  const wrap = $('dup-col-checkboxes');
  wrap.innerHTML = State.headers.map(h =>
    `<label class="col-cb-label">
      <input type="checkbox" value="${h}" checked /> ${h}
    </label>`
  ).join('');
}

// ===================================================
// CLEANING ENGINE
// ===================================================
async function runCleaningPipeline() {
  if (!State.raw.length) {
    toast('No data loaded. Import data first.', 'warning');
    return;
  }

  setStatusDot('processing');
  State.actionsTaken = [];
  let rows = deepClone(State.raw);
  const headers = State.headers;

  // Options
  const exactDupes    = $('rule-exact-dupes').checked;
  const caseDupes     = $('rule-case-dupes').checked;
  const trim          = $('rule-trim').checked;
  const normalizeEmail = $('rule-emails').checked;
  const normalizeDates = $('rule-dates').checked;
  const normalizePhones = $('rule-phones').checked;
  const cleanNames    = $('rule-names').checked;
  const whitespaceMissing = $('rule-whitespace-missing').checked;
  const missingStrategy  = $('missing-strategy').value;
  const customFillVal    = $('custom-fill-value').value;
  const inferTypes_opt   = $('rule-types').checked;

  showProgress('Trimming whitespace…', 10);
  await delay(80);

  // 1. Trim
  if (trim) {
    let cnt = 0;
    for (const row of rows) {
      for (const h of headers) {
        if (row[h] && row[h] !== row[h].trim()) { row[h] = row[h].trim(); cnt++; }
      }
    }
    if (cnt) State.actionsTaken.push({ icon:'✂️', text:'Trimmed whitespace from fields', count: cnt });
  }

  showProgress('Normalizing emails…', 20);
  await delay(60);

  // 2. Normalize emails
  if (normalizeEmail) {
    let cnt = 0;
    for (const row of rows) {
      for (const h of headers) {
        if (State.columnTypes[h] === 'email' && row[h]) {
          const orig = row[h];
          row[h] = row[h].toLowerCase().trim();
          if (row[h] !== orig) cnt++;
        }
      }
    }
    if (cnt) State.actionsTaken.push({ icon:'📧', text:'Normalised email addresses to lowercase', count: cnt });
  }

  showProgress('Normalizing dates…', 30);
  await delay(60);

  // 3. Normalize dates
  if (normalizeDates) {
    const fmt = $('date-format-select').value;
    let cnt = 0;
    for (const row of rows) {
      for (const h of headers) {
        if (State.columnTypes[h] === 'date' && row[h]) {
          const d = new Date(row[h]);
          if (!isNaN(d)) {
            const orig = row[h];
            if (fmt === 'YYYY-MM-DD') row[h] = d.toISOString().slice(0,10);
            else if (fmt === 'MM/DD/YYYY') row[h] = `${pad(d.getMonth()+1)}/${pad(d.getDate())}/${d.getFullYear()}`;
            else if (fmt === 'DD/MM/YYYY') row[h] = `${pad(d.getDate())}/${pad(d.getMonth()+1)}/${d.getFullYear()}`;
            else if (fmt === 'DD-MMM-YYYY') {
              const months = ['Jan','Feb','Mar','Apr','May','Jun','Jul','Aug','Sep','Oct','Nov','Dec'];
              row[h] = `${pad(d.getDate())}-${months[d.getMonth()]}-${d.getFullYear()}`;
            }
            if (row[h] !== orig) cnt++;
          }
        }
      }
    }
    if (cnt) State.actionsTaken.push({ icon:'📅', text:`Standardised ${cnt} date values to ${fmt}`, count: cnt });
  }

  showProgress('Normalizing phone numbers…', 38);
  await delay(60);

  // 4. Normalize phones
  if (normalizePhones) {
    let cnt = 0;
    for (const row of rows) {
      for (const h of headers) {
        if (State.columnTypes[h] === 'phone' && row[h]) {
          const digits = row[h].replace(/\D/g,'');
          if (digits.length >= 10) {
            const orig = row[h];
            row[h] = digits.length === 11 && digits[0] === '1'
              ? `+1-${digits.slice(1,4)}-${digits.slice(4,7)}-${digits.slice(7)}`
              : `+${digits.slice(0,1)}-${digits.slice(1,4)}-${digits.slice(4,7)}-${digits.slice(7)}`;
            if (row[h] !== orig) cnt++;
          }
        }
      }
    }
    if (cnt) State.actionsTaken.push({ icon:'📞', text:`Standardised ${cnt} phone numbers`, count: cnt });
  }

  showProgress('Cleaning name fields…', 45);
  await delay(60);

  // 5. Clean names
  if (cleanNames) {
    let cnt = 0;
    for (const row of rows) {
      for (const h of headers) {
        if (h.toLowerCase().includes('name') && row[h]) {
          const orig = row[h];
          row[h] = row[h].replace(/[^a-zA-Z\s'\-\.]/g, '').replace(/\s+/g,' ').trim();
          if (row[h] !== orig) cnt++;
        }
      }
    }
    if (cnt) State.actionsTaken.push({ icon:'👤', text:`Cleaned special characters from ${cnt} name fields`, count: cnt });
  }

  showProgress('Handling missing values…', 55);
  await delay(80);

  // 6. Missing values
  if (missingStrategy !== 'flag') {
    let cnt = 0;
    // Compute column stats for mean/median/mode
    const colStats = {};
    for (const h of headers) {
      const vals = rows.map(r => (r[h] || '').trim()).filter(Boolean);
      if (State.columnTypes[h] === 'number') {
        const nums = vals.map(Number).filter(v => !isNaN(v)).sort((a,b)=>a-b);
        colStats[h] = {
          mean: nums.length ? nums.reduce((a,b)=>a+b,0)/nums.length : 0,
          median: nums.length ? nums[Math.floor(nums.length/2)] : 0,
        };
      }
      // Mode
      const freq = {};
      vals.forEach(v => freq[v] = (freq[v]||0) + 1);
      const mode = Object.entries(freq).sort((a,b)=>b[1]-a[1])[0];
      colStats[h] = { ...(colStats[h]||{}), mode: mode ? mode[0] : '' };
    }

    for (const row of rows) {
      for (const h of headers) {
        const isEmpty = whitespaceMissing
          ? (row[h] || '').trim() === ''
          : row[h] === '' || row[h] === undefined;
        if (isEmpty) {
          if (missingStrategy === 'remove') { row._toRemove = true; cnt++; break; }
          else if (missingStrategy === 'fill-empty')  { row[h] = ''; cnt++; }
          else if (missingStrategy === 'fill-mean')   { row[h] = colStats[h]?.mean?.toFixed(2) || ''; cnt++; }
          else if (missingStrategy === 'fill-median') { row[h] = colStats[h]?.median ?? ''; cnt++; }
          else if (missingStrategy === 'fill-mode')   { row[h] = colStats[h]?.mode || ''; cnt++; }
          else if (missingStrategy === 'fill-custom') { row[h] = customFillVal; cnt++; }
        }
      }
    }

    if (missingStrategy === 'remove') {
      const before = rows.length;
      rows = rows.filter(r => !r._toRemove);
      const removed = before - rows.length;
      if (removed) State.actionsTaken.push({ icon:'🗑️', text:`Removed ${removed} rows with missing values`, count: removed });
    } else {
      if (cnt) State.actionsTaken.push({ icon:'🔧', text:`Filled ${cnt} missing values (${missingStrategy})`, count: cnt });
    }
  }

  showProgress('Removing duplicates…', 70);
  await delay(100);

  // 7. Remove duplicates
  const dupColChecks = [...document.querySelectorAll('#dup-col-checkboxes input:checked')].map(i => i.value);
  const dedupeHeaders = dupColChecks.length > 0 ? dupColChecks : headers;

  if (exactDupes || caseDupes) {
    const seen = new Set();
    const before = rows.length;
    rows = rows.filter(row => {
      const sig = dedupeHeaders.map(h => {
        let v = (row[h] || '').trim();
        if (caseDupes) v = v.toLowerCase();
        return v;
      }).join('\x00');
      if (seen.has(sig)) return false;
      seen.add(sig);
      return true;
    });
    const removed = before - rows.length;
    if (removed) {
      State.actionsTaken.push({
        icon: '⊘',
        text: `Removed ${removed} duplicate row${removed>1?'s':''} (${caseDupes?'case-insensitive':'exact'} match)`,
        count: removed,
      });
    }
  }

  showProgress('Re-analysing cleaned data…', 85);
  await delay(80);

  // 8. Re-infer types & re-analyse
  if (inferTypes_opt) State.columnTypes = inferTypes(headers, rows);
  rows = analyseRows(rows, headers, {
    trimWhitespace: trim,
    caseInsensitive: caseDupes,
    flagInvalidEmail: $('rule-email-valid').checked,
    flagInvalidNumeric: $('rule-numeric').checked,
  });

  showProgress('Finalising…', 95);
  await delay(60);

  State.working = rows;
  State.cleaned = true;

  // Update UI
  const stats = computeStats(rows);
  updateStatPills(stats);
  updateOverviewStats(stats);
  buildIssueLog(rows, headers);
  renderTable(rows, headers);
  renderColumnAnalysis(headers, rows);
  const q = computeQualityScore(rows, headers);
  updateQualityGauge(q);
  renderActionsTaken();
  updateExportPreview();

  hideProgress();
  setStatusDot('active');

  const msg = State.actionsTaken.length
    ? `Pipeline complete! ${State.actionsTaken.length} action(s) applied.`
    : 'Pipeline complete! No changes needed.';
  toast(msg, 'success');
}

function pad(n) { return String(n).padStart(2, '0'); }
function delay(ms) { return new Promise(r => setTimeout(r, ms)); }

// ===================================================
// ACTIONS TAKEN REPORT
// ===================================================
function renderActionsTaken() {
  const list = $('actions-taken-list');
  if (!State.actionsTaken.length) {
    list.innerHTML = '<p class="issue-empty">No actions were taken — data may already be clean.</p>';
    return;
  }
  list.innerHTML = State.actionsTaken.map(a =>
    `<div class="action-item">
      <span class="action-icon">${a.icon}</span>
      <span class="action-text">${a.text}</span>
      <span class="action-count">×${a.count.toLocaleString()}</span>
    </div>`
  ).join('');
}

// ===================================================
// EXPORT
// ===================================================
function getExportRows() {
  const mode = $('export-rows').value;
  if (mode === 'all') return State.working;
  if (mode === 'flagged') return State.working.filter(r => !(r._issues.length===1 && r._issues[0]==='clean'));
  return State.working.filter(r => r._issues.length===1 && r._issues[0]==='clean');
}

function buildExportData(rows, fmt) {
  const headers = State.headers;
  const showIssueCol = $('export-issue-col').checked;
  const showMeta = $('export-meta').checked;
  const tableName = ($('export-name').value || 'cleaned_data').replace(/\W/g,'_');

  const cols = showIssueCol ? [...headers, '_issues'] : headers;
  const name = $('export-name').value || 'cleaned_data';

  let meta = '';
  if (showMeta) {
    const now = new Date().toISOString();
    meta = `# DataPure Export\n# Generated: ${now}\n# Rows: ${rows.length} | Columns: ${cols.length}\n`;
  }

  if (fmt === 'csv' || fmt === 'tsv') {
    const sep = fmt === 'tsv' ? '\t' : ',';
    const esc = v => {
      const s = String(v ?? '');
      return s.includes(sep) || s.includes('"') || s.includes('\n') ? `"${s.replace(/"/g,'""')}"` : s;
    };
    const header = cols.map(esc).join(sep);
    const body = rows.map(row => {
      const cells = headers.map(h => esc(row[h] ?? ''));
      if (showIssueCol) cells.push(esc((row._issues || []).join('|')));
      return cells.join(sep);
    }).join('\n');
    return (meta ? meta.split('\n').map(l=>'# '+l).join('\n').replace(/# # /g,'# ') + '\n' : '') + header + '\n' + body;
  }

  if (fmt === 'json') {
    const data = rows.map(row => {
      const obj = {};
      for (const h of headers) obj[h] = row[h] ?? null;
      if (showIssueCol) obj._issues = row._issues || [];
      return obj;
    });
    const out = { meta: showMeta ? { generated: new Date().toISOString(), rows: rows.length, columns: cols.length } : undefined, data };
    if (!showMeta) delete out.meta;
    return JSON.stringify(out, null, 2);
  }

  if (fmt === 'sql') {
    const colDefs = headers.map(h => `  \`${h}\` TEXT`).join(',\n');
    let sql = `-- DataPure Export\n-- Generated: ${new Date().toISOString()}\n\n`;
    sql += `CREATE TABLE IF NOT EXISTS \`${tableName}\` (\n${colDefs}\n);\n\n`;
    for (const row of rows) {
      const vals = headers.map(h => `'${String(row[h] ?? '').replace(/'/g,"''")}'`).join(', ');
      sql += `INSERT INTO \`${tableName}\` (${headers.map(h=>`\`${h}\``).join(', ')}) VALUES (${vals});\n`;
    }
    return sql;
  }

  return '';
}

function updateExportPreview() {
  const fmt = document.querySelector('input[name="export-fmt"]:checked')?.value || 'csv';
  const rows = getExportRows();
  const preview = buildExportData(rows.slice(0, 5), fmt);
  $('export-preview').textContent = preview || 'No data to preview.';
}

function downloadFile(content, filename) {
  const blob = new Blob([content], { type: 'text/plain;charset=utf-8' });
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url; a.download = filename;
  document.body.appendChild(a); a.click();
  document.body.removeChild(a); URL.revokeObjectURL(url);
}

// ===================================================
// PANEL NAVIGATION
// ===================================================
function switchPanel(panelId) {
  document.querySelectorAll('.panel').forEach(p => p.classList.remove('active'));
  document.querySelectorAll('.nav-item').forEach(n => n.classList.remove('active'));
  const panel = $('panel-' + panelId);
  if (panel) panel.classList.add('active');
  const nav = $('nav-' + panelId);
  if (nav) nav.classList.add('active');

  const titles = {
    upload: ['Import Data', 'Upload a CSV or paste raw data to get started'],
    clean:  ['Clean & Validate', 'Apply rules and inspect data quality'],
    report: ['Quality Report', 'Summary of data health and actions taken'],
    export: ['Export Data', 'Download cleaned data in your preferred format'],
  };
  const [title, sub] = titles[panelId] || ['DataPure',''];
  $('page-title').textContent    = title;
  $('page-subtitle').textContent = sub;
}

// ===================================================
// DATA LOADING
// ===================================================
function loadData(text) {
  try {
    const delimiter = $('delimiter-select').value;
    const hasHeader = $('header-select').value === 'yes';
    const { headers, rows } = parseCSV(text, delimiter, hasHeader);
    State.raw = rows;
    State.headers = headers;
    State.working = deepClone(rows);
    State.cleaned = false;

    // Infer types
    State.columnTypes = inferTypes(headers, rows);

    // Initial analysis
    State.working = analyseRows(State.working, headers, {
      trimWhitespace: true,
      flagInvalidEmail: true,
      flagInvalidNumeric: true,
    });

    const stats = computeStats(State.working);
    updateStatPills(stats);
    updateOverviewStats(stats);
    buildIssueLog(State.working, headers);
    renderDupColCheckboxes();
    renderTable(State.working, headers);
    renderColumnAnalysis(headers, State.working);
    const q = computeQualityScore(State.working, headers);
    updateQualityGauge(q);
    updateExportPreview();

    setStatusDot('active');
    switchPanel('clean');
    toast(`Loaded ${rows.length.toLocaleString()} rows × ${headers.length} columns successfully.`, 'success');
  } catch (e) {
    toast('Parse error: ' + e.message, 'danger');
    console.error(e);
  }
}

// ===================================================
// INIT & EVENT LISTENERS
// ===================================================
document.addEventListener('DOMContentLoaded', () => {

  // Nav
  document.querySelectorAll('.nav-item').forEach(btn => {
    btn.addEventListener('click', () => switchPanel(btn.dataset.panel));
  });

  // File drag & drop
  const dropZone = $('drop-zone');
  dropZone.addEventListener('click', () => $('file-input').click());
  dropZone.addEventListener('dragover', e => { e.preventDefault(); dropZone.classList.add('drag-over'); });
  dropZone.addEventListener('dragleave', () => dropZone.classList.remove('drag-over'));
  dropZone.addEventListener('drop', e => {
    e.preventDefault(); dropZone.classList.remove('drag-over');
    const file = e.dataTransfer.files[0];
    if (file) readFile(file);
  });

  $('browse-btn').addEventListener('click', e => { e.stopPropagation(); $('file-input').click(); });
  $('file-input').addEventListener('change', e => {
    if (e.target.files[0]) readFile(e.target.files[0]);
  });

  function readFile(file) {
    const reader = new FileReader();
    reader.onload = evt => {
      $('paste-input').value = evt.target.result;
      loadData(evt.target.result);
    };
    reader.readAsText(file);
  }

  // Parse button
  $('parse-btn').addEventListener('click', () => {
    const text = $('paste-input').value;
    if (!text.trim()) { toast('Please paste data or upload a file first.', 'warning'); return; }
    loadData(text);
  });

  // Load sample
  $('load-sample-btn').addEventListener('click', () => {
    $('paste-input').value = SAMPLE_CSV;
    toast('Sample dataset loaded! Click "Parse & Analyse Data" to continue.', 'info');
  });

  // Clear paste
  $('clear-paste-btn').addEventListener('click', () => {
    $('paste-input').value = '';
  });

  // Missing strategy toggle
  $('missing-strategy').addEventListener('change', () => {
    const wrap = $('custom-fill-wrap');
    wrap.classList.toggle('hidden', $('missing-strategy').value !== 'fill-custom');
  });

  // Date format toggle
  $('rule-dates').addEventListener('change', () => {
    const wrap = $('date-format-wrap');
    wrap.classList.toggle('hidden', !$('rule-dates').checked);
  });

  // Run cleaning
  $('run-clean-btn').addEventListener('click', runCleaningPipeline);

  // Reset
  $('reset-btn').addEventListener('click', () => {
    if (!State.raw.length) return;
    State.working = analyseRows(deepClone(State.raw), State.headers, { trimWhitespace: true });
    State.actionsTaken = [];
    State.cleaned = false;
    renderTable(State.working, State.headers);
    const stats = computeStats(State.working);
    updateStatPills(stats);
    updateOverviewStats(stats);
    buildIssueLog(State.working, State.headers);
    const q = computeQualityScore(State.working, State.headers);
    updateQualityGauge(q);
    $('actions-taken-list').innerHTML = '<p class="issue-empty">Run the cleaning pipeline first.</p>';
    toast('Data reset to original.', 'info');
  });

  // Table filters
  document.querySelectorAll('.filter-pill').forEach(btn => {
    btn.addEventListener('click', () => {
      document.querySelectorAll('.filter-pill').forEach(b => b.classList.remove('active'));
      btn.classList.add('active');
      State.activeFilter = btn.dataset.filter;
      renderTable(State.working, State.headers);
    });
  });

  // Table search
  $('table-search').addEventListener('input', e => {
    State.searchQuery = e.target.value;
    renderTable(State.working, State.headers);
  });

  // Export format cards
  document.querySelectorAll('.format-card').forEach(card => {
    card.addEventListener('click', () => {
      document.querySelectorAll('.format-card').forEach(c => c.classList.remove('selected'));
      card.classList.add('selected');
      const radio = card.querySelector('input[type=radio]');
      if (radio) radio.checked = true;
      updateExportPreview();
    });
  });

  // Export options change
  ['export-rows', 'export-issue-col', 'export-meta', 'export-name'].forEach(id => {
    const el = $(id);
    if (el) el.addEventListener('change', updateExportPreview);
  });
  $('export-name').addEventListener('input', updateExportPreview);
  $('refresh-preview-btn').addEventListener('click', updateExportPreview);

  // Download
  $('download-btn').addEventListener('click', () => {
    if (!State.working.length) { toast('No data to export. Import and clean data first.', 'warning'); return; }
    const fmt = document.querySelector('input[name="export-fmt"]:checked')?.value || 'csv';
    const rows = getExportRows();
    const content = buildExportData(rows, fmt);
    const name = ($('export-name').value || 'cleaned_data').replace(/\W/g,'_');
    const ext = { csv:'csv', tsv:'tsv', json:'json', sql:'sql' }[fmt] || 'txt';
    downloadFile(content, `${name}.${ext}`);
    toast(`Downloaded ${name}.${ext} with ${rows.length.toLocaleString()} rows.`, 'success');
  });

  // Copy preview
  $('copy-preview-btn').addEventListener('click', () => {
    const text = $('export-preview').textContent;
    navigator.clipboard.writeText(text).then(() => {
      toast('Preview copied to clipboard!', 'success');
    }).catch(() => toast('Copy failed – please select and copy manually.', 'warning'));
  });
});
