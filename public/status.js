async function load() {
  try {
    const [health, metrics] = await Promise.all([
      fetch('/api/health').then(r => r.json()),
      fetch('/api/metrics').then(r => r.json()),
    ]);

    const statusClass = health.status === 'ok' ? 'ok' : health.status === 'degraded' ? 'degraded' : 'error';
    const statusLabel = health.status === 'ok' ? 'All Systems Operational' : health.status === 'degraded' ? 'Degraded Performance' : 'System Error';

    let html = `
      <div class="status-badge status-${statusClass}">
        <span class="dot dot-${statusClass}"></span>
        ${statusLabel}
      </div>
      <div class="grid">
        <div class="card">
          <div class="card-title">Uptime</div>
          <div class="card-value">${metrics.uptime.uptimeHuman}</div>
          <div class="card-sub">since ${new Date(metrics.uptime.startedAt).toLocaleDateString()}</div>
        </div>
        <div class="card">
          <div class="card-title">Requests</div>
          <div class="card-value">${metrics.requests.requestsPerMin}/min</div>
          <div class="card-sub">${metrics.requests.total} total · ${metrics.requests.errorRate} errors</div>
        </div>
        <div class="card">
          <div class="card-title">Avg Response</div>
          <div class="card-value">${metrics.performance.avgDurationMs}ms</div>
          <div class="card-sub">P95: ${metrics.performance.p95DurationMs}ms</div>
        </div>
        <div class="card">
          <div class="card-title">Memory</div>
          <div class="card-value">${metrics.memory.heapUsed}MB</div>
          <div class="card-sub">RSS: ${metrics.memory.rss}MB · Heap: ${metrics.memory.heapTotal}MB</div>
        </div>
      </div>
      <div class="checks">
        <div class="card-title" style="margin-bottom:0.75rem">UPSTREAM CHECKS</div>
    `;

    for (const [name, check] of Object.entries(health.checks)) {
      const icon = check.status === 'ok' ? '🟢' : check.status === 'degraded' ? '🟡' : '🔴';
      const latency = check.latencyMs ? `${check.latencyMs}ms` : check.error || 'N/A';
      html += `
        <div class="check-row">
          <span class="check-name">${icon} ${name}</span>
          <span class="check-latency">${latency}</span>
        </div>
      `;
    }

    html += `
      </div>
      <button class="refresh-btn" id="refresh-btn" type="button">↻ Refresh</button>
      <p style="color:#444;font-size:0.75rem;margin-top:1rem">Auto-refresh in 30s</p>
    `;

    document.getElementById('content').innerHTML = html;
    document.getElementById('refresh-btn')?.addEventListener('click', load);
  } catch (err) {
    document.getElementById('content').innerHTML = '<p style="color:#f87171">Failed to load status</p>';
  }
}
load();
setInterval(load, 30000);
