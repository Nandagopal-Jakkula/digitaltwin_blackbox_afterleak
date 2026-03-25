// =======================
// Client-side app code (migrated from combined_ifc_thingspeak.html)
// Fetches detection results from server and updates UI/Cesium
// =======================

const LEAK_PRESSURE_THRESHOLD = 0.01; // fallback if server not used
const LEAK_FLOW_THRESHOLD = 0.10;
let csvLoaded = false;

// Dynamic backend URL - detects environment automatically
const getBackendUrl = () => {
  if (window.API_URL) {
    return window.API_URL;
  }
  const isLocalhost = window.location.hostname === 'localhost' || 
                      window.location.hostname === '127.0.0.1' ||
                      window.location.hostname === '0.0.0.0';
  if (isLocalhost) {
    return 'http://127.0.0.1:5000';
  }
  return '';
};

const BACKEND_URL = getBackendUrl();
const API_ENDPOINT = BACKEND_URL ? `${BACKEND_URL}/api` : '/api';
const DETECT_ENDPOINT = `${API_ENDPOINT}/detect`;
const LATEST_ENDPOINT = `${API_ENDPOINT}/latest`;
const UPLOAD_CSV_ENDPOINT = `${API_ENDPOINT}/upload-csv`;
const CLEAR_CSV_ENDPOINT = `${API_ENDPOINT}/clear-csv`;
const STATUS_ENDPOINT = `${API_ENDPOINT}/status`;

console.log('[App] Backend URL:', BACKEND_URL);
console.log('[App] Detect Endpoint:', DETECT_ENDPOINT);
console.log('[App] Latest Endpoint:', LATEST_ENDPOINT);

let allPipes = [];
let filteredPipes = [];
let selectedPipeId = null;
let pipeFeatures = {};

// CSV Upload Functions
function initCsvUpload() {
  const fileInput = document.getElementById('csvFileInput');
  if (fileInput) {
    fileInput.addEventListener('change', handleCsvUpload);
  }
}

async function handleCsvUpload(event) {
  const file = event.target.files[0];
  if (!file) return;

  console.log('[App] Uploading CSV file:', file.name);
  
  const formData = new FormData();
  formData.append('file', file);

  try {
    const response = await fetch(UPLOAD_CSV_ENDPOINT, {
      method: 'POST',
      body: formData
    });

    const result = await response.json();
    
    if (result.success) {
      console.log('[App] CSV uploaded successfully:', result.data);
      csvLoaded = true;
      updateDataSourceUI('CSV');
      
      // Refresh data
      fetchServerDetection();
      fetchLatestTS();
    } else {
      alert('Failed to upload CSV: ' + result.error);
    }
  } catch (error) {
    console.error('[App] CSV upload error:', error);
    alert('Error uploading CSV file');
  }
}

async function clearCsvData() {
  try {
    const response = await fetch(CLEAR_CSV_ENDPOINT, {
      method: 'POST'
    });

    const result = await response.json();
    
    if (result.success) {
      csvLoaded = false;
      updateDataSourceUI('ThingSpeak');
      
      // Refresh data
      fetchServerDetection();
      fetchLatestTS();
    }
  } catch (error) {
    console.error('[App] Clear CSV error:', error);
  }
}

function updateDataSourceUI(source) {
  const dataSourceEl = document.getElementById('dataSource');
  const clearBtn = document.getElementById('clearCsvBtn');
  
  if (dataSourceEl) {
    dataSourceEl.textContent = source;
    dataSourceEl.style.color = source === 'CSV' ? '#4CAF50' : '#888';
  }
  
  if (clearBtn) {
    clearBtn.style.display = source === 'CSV' ? 'inline-block' : 'none';
  }
}

// Helper function to calculate leak status client-side (fallback)
function calculateLeakStatus(pressure, flow) {
  if (pressure === null || flow === null) return 'unknown';
  if (pressure < LEAK_PRESSURE_THRESHOLD || flow < LEAK_FLOW_THRESHOLD) {
    return 'leak';
  }
  return 'normal';
}

function toggleDashboard() {
  const panel = document.getElementById('dashboardPanel');
  panel.classList.toggle('collapsed');
}

function filterPipes() {
  const searchTerm = document.getElementById('pipeSearch').value.toLowerCase();
  filteredPipes = allPipes.filter(pipe =>
    pipe.pipeId.toLowerCase().includes(searchTerm) ||
    pipe.pSensorId?.toLowerCase().includes(searchTerm) ||
    pipe.fSensorId?.toLowerCase().includes(searchTerm)
  );
  renderPipeList();
}

function renderPipeList() {
  const container = document.getElementById('pipeList');

  if (filteredPipes.length === 0) {
    container.innerHTML = `
      <div class="empty-state">
        <div class="icon">🔍</div>
        <div>No pipes found</div>
      </div>
    `;
    return;
  }

  container.innerHTML = filteredPipes.map(pipe => `
    <div class="pipe-card ${pipe.pipeId === selectedPipeId ? 'selected' : ''}"
         onclick="selectPipe('${pipe.pipeId}')">
      <div class="pipe-header">
        <span class="pipe-id">${pipe.pipeId}</span>
        <span class="status-dot ${pipe.leakStatus === 'leak' ? 'leak' : ''}"></span>
      </div>
      <div class="sensor-data">
        <div class="sensor-item">
          <div class="sensor-label">Pressure In</div>
          <div class="sensor-value pressure">
            ${pipe.pressureIn !== null ? pipe.pressureIn.toFixed(2) : '--'}
            <span class="unit">Bar</span>
          </div>
        </div>
        <div class="sensor-item">
          <div class="sensor-label">Pressure Out</div>
          <div class="sensor-value pressure">
            ${pipe.pressureOut !== null ? pipe.pressureOut.toFixed(2) : '--'}
            <span class="unit">Bar</span>
          </div>
        </div>
        <div class="sensor-item">
          <div class="sensor-label">Flow In</div>
          <div class="sensor-value flow">
            ${pipe.flowIn !== null ? pipe.flowIn.toFixed(3) : '--'}
            <span class="unit">L/min</span>
          </div>
        </div>
        <div class="sensor-item">
          <div class="sensor-label">Flow Out</div>
          <div class="sensor-value flow">
            ${pipe.flowOut !== null ? pipe.flowOut.toFixed(3) : '--'}
            <span class="unit">L/min</span>
          </div>
        </div>
      </div>
      <div class="sensor-data" style="margin-top:8px">
        <div class="sensor-item">
          <div class="sensor-label">Pressure Δ</div>
          <div class="sensor-value pressure">
            ${pipe.pressureDelta !== null ? (pipe.pressureDelta > 0 ? '+' : '') + pipe.pressureDelta.toFixed(2) : '--'}
            <span class="unit">Bar</span>
          </div>
        </div>
        <div class="sensor-item">
          <div class="sensor-label">Flow Δ</div>
          <div class="sensor-value flow">
            ${pipe.flowDelta !== null ? (pipe.flowDelta > 0 ? '+' : '') + pipe.flowDelta.toFixed(3) : '--'}
            <span class="unit">L/min</span>
          </div>
        </div>
      </div>
      ${pipe.leakStatus === 'leak' ? `
        <div style="margin-top:8px;padding:8px;background:rgba(255,107,107,0.2);border-radius:6px">
          <div style="color:#ff6b6b;font-weight:700">⚠ LEAK DETECTED</div>
          ${pipe.leakAreaMm2 !== null ? `<div style="color:#ff6b6b;font-size:12px;margin-top:4px">Leak Area: ${pipe.leakAreaMm2.toFixed(2)} mm²</div>` : ''}
        </div>
      ` : ''}
    </div>
  `).join('');
}

function updateStats() {
  const validPipes = allPipes.filter(p => p.pressureIn !== null);
  document.getElementById('totalPipes').textContent = allPipes.length;
  if (validPipes.length > 0) {
    const avgPressure = validPipes.reduce((s, p) => s + p.pressureIn, 0) / validPipes.length;
    document.getElementById('avgPressure').textContent = avgPressure.toFixed(2);
  }
  const leaks = allPipes.filter(p => p.leakStatus === 'leak').length;
  const leakEl = document.getElementById('leakCount');
  if (leakEl) leakEl.textContent = leaks;
}

function updateTimestamp() {
  const now = new Date();
  document.getElementById('lastUpdated').textContent = now.toLocaleTimeString();
}

function selectPipe(pipeId) {
  selectedPipeId = pipeId;
  renderPipeList();

  const feature = pipeFeatures[pipeId];
  if (feature) {
    window.viewer.zoomTo(feature);
    if (window.selectedFeature && window.originalColor) {
      window.selectedFeature.color = window.originalColor.clone();
    }
    window.selectedFeature = feature;
    window.originalColor = feature.color.clone();
    feature.color = Cesium.Color.DARKBLUE.withAlpha(0.9);
  }
}

// Helper: extract digits and map to 'fieldN'
function fieldKeyFromId(fieldId) {
  if (!fieldId) return null;
  const m = String(fieldId).match(/(\d+)/);
  if (!m) return null;
  return 'field' + m[1];
}

// POST pipes to server for detection
async function fetchServerDetection() {
  try {
    if (allPipes.length === 0) {
      console.warn('[fetchServerDetection] No pipes to detect, skipping call');
      return;
    }

    const pipesPayload = allPipes.map(p => ({ 
      pipeId: p.pipeId, 
      pFieldIn: p.pFieldIn,
      pFieldOut: p.pFieldOut,
      fFieldIn: p.fFieldIn,
      fFieldOut: p.fFieldOut,
      burialDepth: p.burialDepth,
      DensityOfEarth: p.DensityOfEarth
    }));

    console.log(`[fetchServerDetection] Sending ${allPipes.length} pipes to ${DETECT_ENDPOINT}`);

    const resp = await fetch(DETECT_ENDPOINT, {
      method: 'POST',
      headers: { 
        'Content-Type': 'application/json',
        'Accept': 'application/json'
      },
      body: JSON.stringify({ pipes: pipesPayload }),
      timeout: 10000
    });

    if (!resp.ok) {
      throw new Error(`HTTP ${resp.status}: ${resp.statusText}`);
    }

    let data;
    try {
      data = await resp.json();
    } catch (parseErr) {
      console.error('[fetchServerDetection] Failed to parse JSON response', parseErr);
      return;
    }

    if (!data || !Array.isArray(data.pipes)) {
      console.warn('[fetchServerDetection] Invalid response structure, expected {pipes: []}', data);
      return;
    }

    // Update local allPipes by pipeId
    for (const p of data.pipes) {
      const target = allPipes.find(x => x.pipeId === p.pipeId);
      if (target) {
        target.pressureIn = (p.pressureIn === null) ? null : Number(p.pressureIn);
        target.pressureOut = (p.pressureOut === null) ? null : Number(p.pressureOut);
        target.flowIn = (p.flowIn === null) ? null : Number(p.flowIn);
        target.flowOut = (p.flowOut === null) ? null : Number(p.flowOut);
        target.pressureDelta = (p.pressureDelta === null) ? null : Number(p.pressureDelta);
        target.flowDelta = (p.flowDelta === null) ? null : Number(p.flowDelta);
        target.leakStatus = p.leakStatus || 'normal';
        target.leakAreaMm2 = (p.leakAreaMm2 === null) ? null : Number(p.leakAreaMm2);
      }
    }

    console.log(`[fetchServerDetection] Updated pipes`);
    
    filterPipes();
    updateStats();
    updateTimestamp();
  } catch (e) {
    console.error('[fetchServerDetection] Error:', e);
  }
}

// Fetch latest ThingSpeak data directly
async function fetchLatestTS() {
  try {
    console.log(`[fetchLatestTS] Fetching from ${LATEST_ENDPOINT}`);

    const resp = await fetch(LATEST_ENDPOINT, {
      method: 'GET',
      headers: { 'Accept': 'application/json' },
      timeout: 10000
    });

    if (!resp.ok) {
      throw new Error(`HTTP ${resp.status}: ${resp.statusText}`);
    }

    let latest;
    try {
      latest = await resp.json();
    } catch (parseErr) {
      console.error('[fetchLatestTS] Failed to parse JSON response', parseErr);
      return;
    }

    if (!latest || typeof latest !== 'object') {
      console.warn('[fetchLatestTS] Invalid response, expected object', latest);
      return;
    }

    console.log('[fetchLatestTS] Received data with keys:', Object.keys(latest).join(', '));
    
    updatePipeData(latest);
  } catch (e) {
    console.error('[fetchLatestTS] Error:', e);
  }
}

window.addEventListener('load', async () => {
  // Initialize CSV upload
  initCsvUpload();
  
  // Cesium initialization
  Cesium.Ion.defaultAccessToken = "eyJhbGciOiJIUzI1NiIsInR5cCI6IkpXVCJ9.eyJqdGkiOiIxYzg3MjkzNy1hN2ZiLTQ1NDktYTZmZS0wMDZhNTg0MDE3NDQiLCJpZCI6MjkwNTA4LCJpYXQiOjE3NjczODM0MzB9.uiMKbic_hC7EnSfVJD1t0cMg7qjVDmlBgTTiiCvKQDk";

  const viewer = new Cesium.Viewer('cesiumContainer', { animation: false, timeline: false, baseLayerPicker: false, imageryProvider: false, infoBox: false });
  window.viewer = viewer;

  const ALLOWED_IFC_PROPERTIES = [
    'textwaterpressuresensoridout','textoutflowsensorid','textassociatedPressureSensorID','textassociatedFlowSensorID','textInstallationType','dimensionsburieddepth','textwaterpressuresensoridin','textPipeID','textPipeMaterial','textinflowsensorid','textDensityOfEarth','DensityOfEarth'
  ];

  // InfoBox overlay
  const infoBoxOverlay = document.createElement('div');
  infoBoxOverlay.id = 'infoBoxOverlay';
  infoBoxOverlay.style.display = 'none';
  document.body.appendChild(infoBoxOverlay);
  
  const infoBoxPanel = document.createElement('div');
  infoBoxPanel.id = 'infoBoxPanel';
  infoBoxPanel.style.display = 'none';
  document.body.appendChild(infoBoxPanel);

  function closeIFCDetails() { 
    const panel = document.getElementById('infoBoxPanel');
    const overlay = document.getElementById('infoBoxOverlay');
    panel.style.display = 'none';
    panel.style.opacity = '0';
    panel.style.transform = 'translate(-50%, -50%) scale(0.8)';
    overlay.style.display = 'none';
    overlay.style.opacity = '0';
  }

  function showIFCDetails(feature) {
    if (!feature || typeof feature.getPropertyIds !== 'function') return;
    const pipeId = getProp(feature, 'textPipeID');
    if (!pipeId) return;

    const propertyIds = feature.getPropertyIds();
    const filteredProps = {};

    for (const id of propertyIds) {
      if (ALLOWED_IFC_PROPERTIES.includes(id)) {
        const value = feature.getProperty(id);
        if (value !== undefined && value !== null && value !== '') {
          filteredProps[id] = value;
        }
      }
    }

    const panel = document.getElementById('infoBoxPanel');
    const overlay = document.getElementById('infoBoxOverlay');

    // Clear content
    panel.innerHTML = '';

    if (Object.keys(filteredProps).length === 0) {
      newPanel.innerHTML = `
        <div>
          <span>PIPE DETAILS</span>
          <span onclick="closeIFCDetails()" style="cursor: pointer;">&times;</span>
        </div>
        <div class="empty-details">
          No details available
        </div>
      `;
    } else {
      const rows = Object.entries(filteredProps).map(([key, value]) => {
        const displayKey = key
          .replace(/text/gi, '')
          .replace(/ID/gi, ' ID')
          .replace(/([A-Z])/g, ' $1')
          .replace(/^ /, '')
          .trim()
          .toUpperCase();

        return `
          <div class="info-row">
            <span class="info-label">${displayKey}</span>
            <span class="info-value">${value}</span>
          </div>
        `;
      }).join('');

      newPanel.innerHTML = `
        <div>
          <span>PIPE DETAILS</span>
          <span onclick="closeIFCDetails()" style="cursor: pointer;">&times;</span>
        </div>
        <div>${rows}</div>
      `;
    }

    // Add backdrop click to close
    newOverlay.addEventListener('click', (e) => {
      if (e.target === newOverlay) closeIFCDetails();
    });

    panel.style.display = 'block';
    overlay.style.display = 'block';
  }

  window.closeIFCDetails = closeIFCDetails;
  window.showIFCDetails = showIFCDetails;

  // ESC key to close
  document.addEventListener('keydown', (e) => {
    if (e.key === 'Escape') {
      closeIFCDetails();
    }
  });

// Use reliable OSM base map
  viewer.imageryLayers.addImageryProvider(new Cesium.OpenStreetMapImageryProvider({
    url: 'https://a.tile.openstreetmap.org/',
    credit: '© OpenStreetMap contributors'
  }));
  viewer.scene.globe.show = true; 
  viewer.scene.skyBox.show = false; 
  viewer.scene.backgroundColor = Cesium.Color.BLACK;

  const tileset = await Cesium.Cesium3DTileset.fromIonAssetId(4356579);
  viewer.scene.primitives.add(tileset);
  await viewer.zoomTo(tileset);

  const SENSOR_CACHE = {};
  tileset.tileVisible.addEventListener(tile => {
    const content = tile.content; 
    if (!content || !content.featuresLength) return;
    for (let i = 0; i < content.featuresLength; i++) {
      const f = content.getFeature(i);
      const sensorId = getProp(f, 'textSensorID');
      if (sensorId && !SENSOR_CACHE[sensorId]) SENSOR_CACHE[sensorId] = f;
    }
  });

  function getProp(feature, name) { 
    if (!feature || typeof feature.getProperty !== 'function') return undefined; 
    return feature.getProperty(name); 
  }
  
  function findSensorFeature(sensorId) { 
    if (!sensorId) return null; 
    return SENSOR_CACHE[sensorId] || null; 
  }

  function getTSValueFromIFCField(fieldId, latestTSData) {
    if (!fieldId || !latestTSData) return null;
    const match = String(fieldId).match(/(\d+)/);
    if (!match) return null;
    const key = 'field' + match[1];
    const raw = latestTSData[key];
    if (raw === undefined || raw === null) return null;
    const num = Number(raw);
    return Number.isFinite(num) ? num : null;
  }

  function updatePipeData(latestTSData) {
    if (!latestTSData) return;
    console.debug('updatePipeData: latest keys', Object.keys(latestTSData || {}));
    for (const pipe of allPipes) {
      const pressureIn = getTSValueFromIFCField(pipe.pFieldIn, latestTSData);
      const pressureOut = getTSValueFromIFCField(pipe.pFieldOut, latestTSData);
      const flowIn = getTSValueFromIFCField(pipe.fFieldIn, latestTSData);
      const flowOut = getTSValueFromIFCField(pipe.fFieldOut, latestTSData);
      
      pipe.pressureIn = pressureIn;
      pipe.pressureOut = pressureOut;
      pipe.flowIn = flowIn;
      pipe.flowOut = flowOut;
      
      pipe.pressureDelta = (pressureIn !== null && pressureOut !== null) ? pressureIn - pressureOut : null;
      pipe.flowDelta = (flowIn !== null && flowOut !== null) ? flowIn - flowOut : null;
      
      const leakStatus = (pipe.pressureDelta !== null && pipe.pressureDelta > LEAK_PRESSURE_THRESHOLD) || 
                         (pipe.flowDelta !== null && pipe.flowDelta > LEAK_FLOW_THRESHOLD) ? 'leak' : 
                         (pipe.pressureDelta === null || pipe.flowDelta === null ? 'unknown' : 'normal');
      pipe.leakStatus = leakStatus;
    }
    filterPipes();
    updateStats();
    updateTimestamp();
  }

  function collectPipes() {
    allPipes = []; 
    pipeFeatures = {};
    const tiles = tileset._selectedTiles; 
    if (!tiles) return;
    let skippedCount = 0;
    for (const tile of tiles) {
      const c = tile.content; 
      if (!c || !c.featuresLength) continue;
      for (let i = 0; i < c.featuresLength; i++) {
        const f = c.getFeature(i);
        const pipeId = getProp(f, 'textPipeID');
        if (pipeId) {
          const pSensorIdIn = getProp(f, 'textwaterpressuresensoridin');
          const fSensorIdIn = getProp(f, 'textinflowsensorid');
          const pSensorIdOut = getProp(f, 'textwaterpressuresensoridout');
          const fSensorIdOut = getProp(f, 'textoutflowsensorid');
          
          if (!pSensorIdIn || !pSensorIdOut) {
            console.log(`[collectPipes] Skipping ${pipeId}: missing pressure sensor`);
            skippedCount++;
            continue;
          }
          
          const pSensorIn = findSensorFeature(pSensorIdIn);
          const fSensorIn = findSensorFeature(fSensorIdIn);
          const pSensorOut = findSensorFeature(pSensorIdOut);
          const fSensorOut = findSensorFeature(fSensorIdOut);
          
          const pFieldIn = getProp(pSensorIn, 'textfieldid');
          const fFieldIn = getProp(fSensorIn, 'textfieldid');
          const pFieldOut = getProp(pSensorOut, 'textfieldid');
          const fFieldOut = getProp(fSensorOut, 'textfieldid');
          
          const burialDepth = getProp(f, 'dimensionsburieddepth');
          const DensityOfEarth = getProp(f, 'textDensityOfEarth');
          
          console.log(`[collectPipes] Pipe ${pipeId}: DensityOfEarth = ${DensityOfEarth}, burialDepth = ${burialDepth}`);
          
          pipeFeatures[pipeId] = f;
          allPipes.push({ 
            pipeId, 
            pSensorIdIn, fSensorIdIn, pSensorIdOut, fSensorIdOut,
            pFieldIn, fFieldIn, pFieldOut, fFieldOut,
            burialDepth, DensityOfEarth,
            pressureIn: null, flowIn: null, pressureOut: null, flowOut: null,
            pressureDelta: null, flowDelta: null,
            leakStatus: 'normal', leakAreaMm2: null
          });
        }
      }
    }
    filteredPipes = [...allPipes]; 
    updateStats(); 
    renderPipeList(); 
    console.log(`[collectPipes] Collected ${allPipes.length} pipes (skipped ${skippedCount})`);
  }

  setTimeout(() => {
    collectPipes();
    fetchServerDetection();
    fetchLatestTS();
    setInterval(fetchServerDetection, 10000);
    setInterval(fetchLatestTS, 10000);
  }, 2000);

  // Hover tooltip
  const hoverDiv = document.createElement('div');
  hoverDiv.style.cssText = 'position:absolute;background:rgba(0,0,0,0.9);color:white;padding:10px 14px;border-radius:8px;font-size:13px;pointer-events:none;display:none;z-index:1000;box-shadow:0 4px 15px rgba(0,0,0,0.4);border:1px solid rgba(0,217,255,0.3);';
  document.body.appendChild(hoverDiv);

  let selectedFeature = null; 
  let originalColor = null; 
  window.selectedFeature = selectedFeature; 
  window.originalColor = originalColor;
  const handler = new Cesium.ScreenSpaceEventHandler(viewer.scene.canvas);

  handler.setInputAction((movement) => {
    const picked = viewer.scene.pick(movement.position);
    if (!Cesium.defined(picked) || !picked.getProperty) return;
    const pipeId = getProp(picked, 'textPipeID'); 
    if (!pipeId) return;
    if (selectedFeature && originalColor) selectedFeature.color = originalColor.clone();
    selectedFeature = picked; 
    originalColor = picked.color.clone(); 
    picked.color = Cesium.Color.DARKBLUE.withAlpha(0.9);
    window.selectedFeature = selectedFeature; 
    window.originalColor = originalColor;
    selectPipe(pipeId);
    showIFCDetails(picked);
  }, Cesium.ScreenSpaceEventType.LEFT_CLICK);

  handler.setInputAction((movement) => {
    const picked = viewer.scene.pick(movement.endPosition);
    if (!Cesium.defined(picked) || !picked.getProperty) { hoverDiv.style.display = 'none'; return; }
    const pipeId = getProp(picked, 'textPipeID'); 
    if (!pipeId) { hoverDiv.style.display = 'none'; return; }
    
    const pipeObj = allPipes.find(x => x.pipeId === pipeId);
    if (!pipeObj) { hoverDiv.style.display = 'none'; return; }
    
    const pressureDelta = pipeObj.pressureDelta ?? null;
    const flowDelta = pipeObj.flowDelta ?? null;
    
    const leakStatus = (pressureDelta !== null && pressureDelta > LEAK_PRESSURE_THRESHOLD) || 
                       (flowDelta !== null && flowDelta > LEAK_FLOW_THRESHOLD) ? 'leak' : 
                       (pressureDelta === null || flowDelta === null ? 'unknown' : 'normal');
    const leakColor = leakStatus === 'leak' ? '#ff4757' : (leakStatus === 'unknown' ? '#888' : '#4CAF50');
    const leakText = leakStatus === 'leak' ? '⚠ LEAK DETECTED' : (leakStatus === 'unknown' ? 'Status Unknown' : '✓ Normal');
    
    hoverDiv.innerHTML = `
      <div style="font-weight:600;margin-bottom:8px;color:#00d9ff">${pipeId}</div>
      <div style="display:grid;grid-template-columns:1fr 1fr;gap:10px">
        <div>
          <div style="color:#888;font-size:10px">PRESSURE Δ</div>
          <div style="color:#ff6b6b;font-weight:600">${pressureDelta !== null ? (pressureDelta > 0 ? '+' : '') + pressureDelta.toFixed(2) : '--'} Bar</div>
        </div>
        <div>
          <div style="color:#888;font-size:10px">FLOW Δ</div>
          <div style="color:#4ecdc4;font-weight:600">${flowDelta !== null ? (flowDelta > 0 ? '+' : '') + flowDelta.toFixed(3) : '--'} L/min</div>
        </div>
      </div>
      <div style="margin-top:8px;padding-top:8px;border-top:1px solid rgba(255,255,255,0.1);">
        <div style="color:#888;font-size:10px">STATUS</div>
        <div style="color:${leakColor};font-weight:600;font-size:12px">${leakText}</div>
      </div>
    `;
    hoverDiv.style.left = movement.endPosition.x + 15 + 'px'; 
    hoverDiv.style.top = movement.endPosition.y + 15 + 'px'; 
    hoverDiv.style.display = 'block';
  }, Cesium.ScreenSpaceEventType.MOUSE_MOVE);

  console.log('Dashboard initialized successfully');
});

