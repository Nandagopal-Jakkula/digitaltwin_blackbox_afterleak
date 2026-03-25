from flask import Flask, request, jsonify, send_from_directory, abort
from flask_cors import CORS
import requests
import os
import math
import re
import csv
import io

app = Flask(__name__)
CORS(app)

# Configuration
DEBUG_MODE = True

# ThingSpeak URL
THINGSPEAK_URL = os.environ.get('THINGSPEAK_URL') or "https://api.thingspeak.com/channels/3104829/feeds/last.json?api_key=NYQKK6PS1ANTGD29"
LEAK_PRESSURE_THRESHOLD = float(os.environ.get('LEAK_PRESSURE_THRESHOLD', '0.010'))
LEAK_FLOW_THRESHOLD = float(os.environ.get('LEAK_FLOW_THRESHOLD', '0.10'))

# Store uploaded CSV data
csv_data_cache = {}

# Constants for leak area calculation (Orifice Equation)
WATER_DENSITY = 1000
DISCHARGE_COEFFICIENT = 0.7
GRAVITY = 9.81


def parse_csv_data(csv_content):
    """Parse CSV data and return ThingSpeak-like format."""
    global csv_data_cache
    
    try:
        reader = csv.DictReader(io.StringIO(csv_content))
        rows = list(reader)
        
        if not rows:
            return None
        
        latest = rows[-1]
        
        result = {
            "channel_id": 9999999,
            "created_at": latest.get('created_at', ''),
        }
        
        for key, value in latest.items():
            if key.startswith('field') and value.strip():
                try:
                    result[key] = float(value)
                except ValueError:
                    result[key] = value
        
        csv_data_cache = result
        
        if DEBUG_MODE:
            print(f"[DEBUG] CSV parsed: {len(rows)} rows")
            print(f"[DEBUG] Fields: {[(k, v) for k, v in result.items() if k.startswith('field')]}")
        
        return result
        
    except Exception as e:
        if DEBUG_MODE:
            print(f"[DEBUG] CSV parse error: {e}")
        return None


def fetch_thingspeak():
    """Fetch data from ThingSpeak API or CSV cache."""
    global csv_data_cache
    
    if csv_data_cache:
        if DEBUG_MODE:
            print("[DEBUG] Using uploaded CSV data")
        return csv_data_cache
    
    try:
        r = requests.get(THINGSPEAK_URL, timeout=6)
        if r.status_code == 200:
            try:
                return r.json()
            except ValueError:
                return {}
        return {}
    except Exception:
        return {}


def extract_field_value(latest, fieldId):
    """Extract value from field ID (e.g., 'field1' -> 1)."""
    if not fieldId or not latest:
        return None
    
    if isinstance(fieldId, str) and fieldId.strip() == '':
        return None
    
    m = re.search(r"(\d+)", str(fieldId))
    if not m:
        return None
    key = 'field' + m.group(1)
    raw = latest.get(key)
    
    if raw is None:
        return None
    if isinstance(raw, str):
        raw = raw.strip()
        if raw == '' or raw.lower() == 'null' or raw.lower() == 'none':
            return None
    
    try:
        return float(raw)
    except (ValueError, TypeError):
        return None


def calculate_leak_area_mm2(flowDeltaLmin, pressureInBar, burialDepth, soilDensity):
    """Calculate leak area using Orifice Equation."""
    if flowDeltaLmin is None or pressureInBar is None or burialDepth is None or soilDensity is None:
        return None
    
    if flowDeltaLmin <= 0:
        return None
    
    try:
        flowDeltaM3s = flowDeltaLmin / 60000.0
        soilPressurePa = float(soilDensity) * GRAVITY * float(burialDepth)
        pressureInPa = pressureInBar * 100000
        deltaPe = pressureInPa - soilPressurePa
        
        if deltaPe > 0:
            leakAreaM2 = flowDeltaM3s / (DISCHARGE_COEFFICIENT * math.sqrt(2 * deltaPe / WATER_DENSITY))
            leakAreaMm2 = leakAreaM2 * 1000000
            return leakAreaMm2
    except Exception:
        pass
    
    return None


@app.route('/')
def index():
    ROOT = os.path.abspath(os.path.dirname(__file__))
    return send_from_directory(ROOT, 'index.html')


@app.route('/api/latest')
def latest():
    data = fetch_thingspeak()
    if DEBUG_MODE and data:
        data['_debug'] = {
            'fields': {k: v for k, v in data.items() if k.startswith('field')},
            'data_source': 'csv' if csv_data_cache else 'thingspeak'
        }
    return jsonify(data)


@app.route('/api/detect', methods=['POST'])
def detect():
    body = request.get_json(silent=True) or {}
    pipes = body.get('pipes', [])
    latest = fetch_thingspeak()
    result = []
    
    if DEBUG_MODE:
        print(f"[DEBUG] Data source: {'csv' if csv_data_cache else 'thingspeak'}")
        print(f"[DEBUG] Available fields: {[(k, latest.get(k)) for k in sorted(latest.keys()) if k.startswith('field')]}")
    
    for p in pipes:
        pipeId = p.get('pipeId')
        pFieldIn = p.get('pFieldIn')
        pFieldOut = p.get('pFieldOut')
        fFieldIn = p.get('fFieldIn')
        fFieldOut = p.get('fFieldOut')
        burialDepth = p.get('burialDepth')
        soilDensity = p.get('DensityOfEarth')
        
        pressureIn = extract_field_value(latest, pFieldIn)
        pressureOut = extract_field_value(latest, pFieldOut)
        flowIn = extract_field_value(latest, fFieldIn)
        flowOut = extract_field_value(latest, fFieldOut)
        
        if DEBUG_MODE:
            print(f"[DEBUG] Pipe {pipeId}: pFieldIn={pFieldIn}, pFieldOut={pFieldOut}, fFieldIn={fFieldIn}, fFieldOut={fFieldOut}")
            print(f"[DEBUG] Pipe {pipeId}: pressureIn={pressureIn}, pressureOut={pressureOut}, flowIn={flowIn}, flowOut={flowOut}")
        
        pressureDelta = None
        flowDelta = None
        leakStatus = 'unknown'
        leakAreaMm2 = None
        
        if pressureIn is not None and pressureOut is not None:
            pressureDelta = pressureIn - pressureOut
            leakStatus = 'normal'
            
            if abs(pressureDelta) > LEAK_PRESSURE_THRESHOLD:
                leakStatus = 'leak'
        
        if flowIn is not None and flowOut is not None:
            flowDelta = flowIn - flowOut
            if leakStatus == 'unknown':
                leakStatus = 'normal'
            
            if abs(flowDelta) > LEAK_FLOW_THRESHOLD:
                leakStatus = 'leak'
            
            if leakStatus == 'leak':
                leakAreaMm2 = calculate_leak_area_mm2(abs(flowDelta), pressureIn, burialDepth, soilDensity)
                if DEBUG_MODE and leakAreaMm2:
                    print(f"[DEBUG] Pipe {pipeId}: Leak area = {leakAreaMm2:.2f} mm²")
        
        result.append({
            'pipeId': pipeId,
            'pressureIn': pressureIn,
            'pressureOut': pressureOut,
            'flowIn': flowIn,
            'flowOut': flowOut,
            'pressureDelta': pressureDelta,
            'flowDelta': flowDelta,
            'leakStatus': leakStatus,
            'leakAreaMm2': leakAreaMm2
        })
    
    if DEBUG_MODE:
        leaks = [r for r in result if r.get('leakStatus') == 'leak']
        print(f"[DEBUG] Leak Detection: {len(leaks)} leak(s) detected")
    
    return jsonify({ 'pipes': result, 'latestTS': latest })


@app.route('/api/upload-csv', methods=['POST'])
def upload_csv():
    """Handle CSV file upload."""
    global csv_data_cache
    
    if 'file' not in request.files:
        return jsonify({'error': 'No file provided'}), 400
    
    file = request.files['file']
    if file.filename == '':
        return jsonify({'error': 'No file selected'}), 400
    
    if not file.filename.endswith('.csv'):
        return jsonify({'error': 'File must be a CSV'}), 400
    
    try:
        content = file.read().decode('utf-8')
        parsed_data = parse_csv_data(content)
        
        if parsed_data is None:
            return jsonify({'error': 'Failed to parse CSV file'}), 400
        
        return jsonify({
            'success': True,
            'message': 'CSV uploaded successfully',
            'data': {
                'fields': {k: v for k, v in parsed_data.items() if k.startswith('field')},
                'created_at': parsed_data.get('created_at')
            }
        })
        
    except Exception as e:
        return jsonify({'error': str(e)}), 500


@app.route('/api/clear-csv', methods=['POST'])
def clear_csv():
    """Clear uploaded CSV data."""
    global csv_data_cache
    csv_data_cache = {}
    return jsonify({'success': True, 'message': 'CSV data cleared'})


@app.route('/api/status')
def status():
    """Return current data source status."""
    return jsonify({
        'data_source': 'csv' if csv_data_cache else 'thingspeak',
        'csv_loaded': bool(csv_data_cache)
    })


@app.route('/<path:filename>')
def serve_file(filename):
    ROOT = os.path.abspath(os.path.dirname(__file__))
    if '..' in filename or filename.startswith('/'):
        abort(404)
    file_path = os.path.join(ROOT, filename)
    if os.path.isfile(file_path):
        return send_from_directory(os.path.dirname(file_path), os.path.basename(file_path))
    abort(404)


if __name__ == '__main__':
    print("=" * 60)
    print("Pipeline Leak Detection Server")
    print("=" * 60)
    print("Field Mapping:")
    print("  Flow fields: field1, field3, field5")
    print("  Pressure fields: field2, field4, field6")
    print("=" * 60)
    app.run(host='0.0.0.0', port=int(os.environ.get('PORT', 5000)), debug=DEBUG_MODE)

