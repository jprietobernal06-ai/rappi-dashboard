/* dashboard.js — Rappi Store Availability Dashboard */

// ── Estado global ──────────────────────────────────────────────
const State = {
  allPoints:   [],
  stats:       {},
  daily:       [],
  hourly:      [],
  chatHistory: [],
  charts: {
    time:   null,
    daily:  null,
    hourly: null,
  },
};

// ── Chart.js defaults ──────────────────────────────────────────
Chart.defaults.color        = '#8892a4';
Chart.defaults.borderColor  = '#0f3460';
Chart.defaults.font.family  = "'Segoe UI', system-ui, sans-serif";

// ── Helpers ────────────────────────────────────────────────────
const fmt    = n => n.toLocaleString('es-CO');
const fmtM   = v => (v / 1e6).toFixed(2) + 'M';
const getCtx = id => document.getElementById(id).getContext('2d');


// ── API calls ──────────────────────────────────────────────────
async function fetchJSON(url) {
  const res = await fetch(url);
  if (!res.ok) throw new Error(`HTTP ${res.status} en ${url}`);
  return res.json();
}

async function loadAllData() {
  const [points, stats, daily, hourly] = await Promise.all([
    fetchJSON('/api/data'),
    fetchJSON('/api/stats'),
    fetchJSON('/api/daily'),
    fetchJSON('/api/hourly'),
  ]);
  State.allPoints = points;
  State.stats     = stats;
  State.daily     = daily;
  State.hourly    = hourly;
}


// ── KPI Cards ─────────────────────────────────────────────────
function renderKPIs() {
  const { stats, daily } = State;
  const avgUptime = daily.reduce((s, d) => s + d.uptime_pct, 0) / daily.length;
  const bestDay   = daily.reduce((a, b) => a.avg > b.avg ? a : b);
  const worstDay  = daily.reduce((a, b) => a.avg < b.avg ? a : b);

  document.getElementById('kpi-grid').innerHTML = `
    <div class="kpi-card" style="--accent:var(--orange)">
      <div class="kpi-icon">🏪</div>
      <div class="kpi-label">Promedio de Tiendas</div>
      <div class="kpi-value">${fmt(stats.overall.avg)}</div>
      <div class="kpi-sub">Durante todo el periodo</div>
    </div>
    <div class="kpi-card" style="--accent:var(--green)">
      <div class="kpi-icon">📈</div>
      <div class="kpi-label">Máximo Alcanzado</div>
      <div class="kpi-value">${fmt(stats.overall.max)}</div>
      <div class="kpi-sub">Pico histórico del periodo</div>
    </div>
    <div class="kpi-card" style="--accent:var(--yellow)">
      <div class="kpi-icon">⚡</div>
      <div class="kpi-label">Uptime Promedio</div>
      <div class="kpi-value">${avgUptime.toFixed(1)}%</div>
      <div class="kpi-sub">Tiendas online vs total mediciones</div>
    </div>
    <div class="kpi-card" style="--accent:var(--purple)">
      <div class="kpi-icon">🏆</div>
      <div class="kpi-label">Mejor Día</div>
      <div class="kpi-value" style="font-size:1rem">${bestDay.date}</div>
      <div class="kpi-sub">${fmt(bestDay.avg)} tiendas promedio</div>
    </div>
  `;
}


// ── Time Series Chart ──────────────────────────────────────────
function renderTimeChart(points) {
  if (State.charts.time) State.charts.time.destroy();

  State.charts.time = new Chart(getCtx('timeChart'), {
    type: 'line',
    data: {
      labels:   points.map(p => p.t),
      datasets: [{
        label:           'Tiendas Visibles',
        data:            points.map(p => p.v),
        borderColor:     '#ff441b',
        backgroundColor: 'rgba(255,68,27,0.07)',
        borderWidth:     1.5,
        pointRadius:     0,
        fill:            true,
        tension:         0.2,
      }],
    },
    options: {
      responsive:          true,
      maintainAspectRatio: false,
      animation:           { duration: 350 },
      interaction:         { mode: 'index', intersect: false },
      plugins: {
        legend: { display: false },
        tooltip: {
          callbacks: {
            label: ctx => `  ${fmt(ctx.parsed.y)} tiendas`,
          },
        },
      },
      scales: {
        x: {
          type: 'time',
          time: {
            unit: 'day',
            displayFormats: { day: 'dd MMM', hour: 'HH:mm' },
          },
          ticks: { maxTicksLimit: 11 },
          grid:  { color: 'rgba(15,52,96,.5)' },
        },
        y: {
          ticks: { callback: v => fmtM(v) },
          grid:  { color: 'rgba(15,52,96,.5)' },
        },
      },
    },
  });
}


// ── Daily Bar Chart ────────────────────────────────────────────
function renderDailyChart() {
  if (State.charts.daily) State.charts.daily.destroy();

  const maxAvg = Math.max(...State.daily.map(d => d.avg));

  State.charts.daily = new Chart(getCtx('dailyChart'), {
    type: 'bar',
    data: {
      labels:   State.daily.map(d => d.date.slice(5)),
      datasets: [{
        label:           'Promedio diario',
        data:            State.daily.map(d => d.avg),
        backgroundColor: State.daily.map(d =>
          d.avg === maxAvg ? '#00d4aa' : 'rgba(255,68,27,0.55)'
        ),
        borderRadius: 5,
      }],
    },
    options: {
      responsive:          true,
      maintainAspectRatio: false,
      animation:           { duration: 350 },
      plugins: {
        legend: { display: false },
        tooltip: {
          callbacks: { label: ctx => ` ${fmt(ctx.parsed.y)} tiendas` },
        },
      },
      scales: {
        x: { grid: { display: false } },
        y: {
          ticks: { callback: v => fmtM(v) },
          grid:  { color: 'rgba(15,52,96,.5)' },
        },
      },
    },
  });
}


// ── Hourly Line Chart ──────────────────────────────────────────
function renderHourlyChart() {
  if (State.charts.hourly) State.charts.hourly.destroy();

  State.charts.hourly = new Chart(getCtx('hourlyChart'), {
    type: 'line',
    data: {
      labels:   State.hourly.map(h => h.label),
      datasets: [{
        label:           'Promedio por hora',
        data:            State.hourly.map(h => h.avg),
        borderColor:     '#a78bfa',
        backgroundColor: 'rgba(167,139,250,0.1)',
        borderWidth:     2,
        pointRadius:     2,
        fill:            true,
        tension:         0.4,
      }],
    },
    options: {
      responsive:          true,
      maintainAspectRatio: false,
      animation:           { duration: 350 },
      plugins: {
        legend: { display: false },
        tooltip: {
          callbacks: { label: ctx => ` ${fmt(ctx.parsed.y)} tiendas` },
        },
      },
      scales: {
        x: { grid: { display: false } },
        y: {
          ticks: { callback: v => fmtM(v) },
          grid:  { color: 'rgba(15,52,96,.5)' },
        },
      },
    },
  });
}


// ── Anomalies ──────────────────────────────────────────────────
function renderAnomalies() {
  const drops = State.stats.worst_drops || [];
  const el    = document.getElementById('anomaly-list');

  if (!drops.length) {
    el.innerHTML = '<p style="color:var(--muted);font-size:.8rem">No se detectaron caídas significativas.</p>';
    return;
  }

  el.innerHTML = drops.map(d => `
    <div class="anomaly-row">
      <span class="a-time">📅 ${d.time.replace('T', ' ')}</span>
      <span class="a-val">${fmt(d.val)} tiendas</span>
      <span class="a-pct">${d.pct}%</span>
    </div>
  `).join('');
}


// ── Day select ─────────────────────────────────────────────────
function populateDaySelect() {
  const sel = document.getElementById('day-sel');
  State.daily.forEach(d => {
    const opt = document.createElement('option');
    opt.value       = d.date;
    opt.textContent = d.date;
    sel.appendChild(opt);
  });
}

function setRange(mode, btn) {
  document.querySelectorAll('.fbtn').forEach(b => b.classList.remove('active'));
  btn.classList.add('active');
  const sel = document.getElementById('day-sel');
  if (mode === 'day') {
    sel.style.display = '';
  } else {
    sel.style.display = 'none';
    renderTimeChart(State.allPoints);
  }
}

async function filterDay(day) {
  if (!day) return;
  const pts = await fetchJSON(`/api/data?start=${day}T00:00:00&end=${day}T23:59:59`);
  renderTimeChart(pts.length ? pts : State.allPoints);
}


// ── Chat ────────────────────────────────────────────────────────
function addMessage(role, text) {
  const container = document.getElementById('chat-msgs');
  const typing    = document.getElementById('typing');
  const div       = document.createElement('div');
  div.className   = `msg ${role}`;
  const icon      = role === 'user' ? '👤' : '🤖';
  div.innerHTML   = `
    <div class="mavatar">${icon}</div>
    <div class="bubble">${text.replace(/\n/g, '<br>')}</div>
  `;
  container.insertBefore(div, typing);
  container.scrollTop = container.scrollHeight;
}

function sendQuick(question) {
  document.getElementById('chat-input').value = question;
  sendMessage();
}

function handleKey(e) {
  if (e.key === 'Enter' && !e.shiftKey) {
    e.preventDefault();
    sendMessage();
  }
}

async function sendMessage() {
  const input = document.getElementById('chat-input');
  const msg   = input.value.trim();
  if (!msg) return;

  input.value = '';
  document.getElementById('send-btn').disabled = true;

  addMessage('user', msg);
  State.chatHistory.push({ role: 'user', content: msg });

  document.getElementById('typing').classList.add('on');
  document.getElementById('chat-msgs').scrollTop = 99999;

  try {
    const res = await fetch('/api/chat', {
      method:  'POST',
      headers: { 'Content-Type': 'application/json' },
      body:    JSON.stringify({ messages: State.chatHistory }),
    });

    const data = await res.json();
    document.getElementById('typing').classList.remove('on');

    if (data.error) {
      addMessage('assistant', `❌ ${data.error}`);
    } else {
      addMessage('assistant', data.response);
      State.chatHistory.push({ role: 'assistant', content: data.response });
    }
  } catch (err) {
    document.getElementById('typing').classList.remove('on');
    addMessage('assistant', `❌ Error al conectar con el servidor Flask: ${err.message}`);
  }

  document.getElementById('send-btn').disabled = false;
}


// ── Init ────────────────────────────────────────────────────────
async function init() {
  try {
    await loadAllData();
    renderKPIs();
    renderTimeChart(State.allPoints);
    renderDailyChart();
    renderHourlyChart();
    renderAnomalies();
    populateDaySelect();
  } catch (err) {
    console.error('Error cargando datos:', err);
    document.getElementById('kpi-grid').innerHTML =
      `<p style="color:var(--red);grid-column:1/-1">
        ❌ Error cargando datos. ¿Corriste prepare_data.py y está Flask activo?<br>
        <small>${err.message}</small>
      </p>`;
  }
}

document.addEventListener('DOMContentLoaded', init);
