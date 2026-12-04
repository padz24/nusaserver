document.addEventListener('DOMContentLoaded', () => {
  const { socket, apiFetch, showToast } = window.NusaApp;

  const historyEl = document.getElementById('initialMetricsHistory');
  const history = historyEl ? JSON.parse(historyEl.textContent || '[]') : [];

  const ctx = document.getElementById('metricsChart');
  let chart = null;

  function makeVerticalFill(canvasEl, colorTop, colorBottom) {
    const context = canvasEl.getContext('2d');
    if (!context) return colorTop;
    const grad = context.createLinearGradient(0, 0, 0, canvasEl.clientHeight || 250);
    grad.addColorStop(0, colorTop);
    grad.addColorStop(1, colorBottom);
    return grad;
  }

  function readChartTheme() {
    const styles = getComputedStyle(document.documentElement);
    const isDark = typeof window.NusaApp?.isDarkTheme === 'function'
      ? window.NusaApp.isDarkTheme()
      : document.documentElement.getAttribute('data-lg-theme') === 'dark-obsidian';
    const cpuTop = styles.getPropertyValue('--series-cpu-fill').trim() || (isDark ? 'rgba(241, 245, 249, 0.22)' : 'rgba(30, 41, 59, 0.20)');
    const ramTop = styles.getPropertyValue('--series-ram-fill').trim() || (isDark ? 'rgba(148, 163, 184, 0.20)' : 'rgba(100, 116, 139, 0.18)');
    const zeroAlpha = 'rgba(0, 0, 0, 0)';
    return {
      cpuColor: styles.getPropertyValue('--series-cpu').trim() || (isDark ? '#f1f5f9' : '#1e293b'),
      cpuFill: ctx ? makeVerticalFill(ctx, cpuTop, zeroAlpha) : cpuTop,
      ramColor: styles.getPropertyValue('--series-ram').trim() || (isDark ? '#94a3b8' : '#64748b'),
      ramFill: ctx ? makeVerticalFill(ctx, ramTop, zeroAlpha) : ramTop,
      gridColor: styles.getPropertyValue('--chart-grid').trim() || (isDark ? 'rgba(255, 255, 255, 0.10)' : 'rgba(15, 23, 42, 0.09)'),
      tickColor: styles.getPropertyValue('--text-muted').trim() || (isDark ? '#bcc7d8' : '#475569'),
      tooltipBg: styles.getPropertyValue('--chart-tooltip-bg').trim() || (isDark ? 'rgba(11, 15, 23, 0.94)' : 'rgba(15, 23, 42, 0.92)'),
      tooltipText: styles.getPropertyValue('--chart-tooltip-text').trim() || '#f8fafc',
      tooltipBorder: styles.getPropertyValue('--chart-tooltip-border').trim() || 'rgba(255, 255, 255, 0.22)',
    };
  }

  function applyChartTheme() {
    if (!chart) return;
    const t = readChartTheme();
    chart.data.datasets[0].borderColor = t.cpuColor;
    chart.data.datasets[0].backgroundColor = t.cpuFill;
    chart.data.datasets[1].borderColor = t.ramColor;
    chart.data.datasets[1].backgroundColor = t.ramFill;
    chart.options.scales.y.grid.color = t.gridColor;
    chart.options.scales.y.ticks.color = t.tickColor;
    chart.options.scales.x.ticks.color = t.tickColor;
    chart.options.plugins.tooltip.backgroundColor = t.tooltipBg;
    chart.options.plugins.tooltip.titleColor = t.tooltipText;
    chart.options.plugins.tooltip.bodyColor = t.tooltipText;
    chart.options.plugins.tooltip.borderColor = t.tooltipBorder;
    chart.update('none');
  }

  if (ctx && typeof Chart !== 'undefined') {
    const t = readChartTheme();
    const labels = history.map((h) => h.label);
    const cpuData = history.map((h) => h.cpu);
    const ramData = history.map((h) => h.ram);

    chart = new Chart(ctx, {
      type: 'line',
      data: {
        labels,
        datasets: [
          {
            label: 'CPU',
            data: cpuData,
            borderColor: t.cpuColor,
            backgroundColor: t.cpuFill,
            borderWidth: 2,
            fill: true,
            tension: 0.35,
            pointRadius: 0,
            pointHoverRadius: 4,
          },
          {
            label: 'RAM',
            data: ramData,
            borderColor: t.ramColor,
            backgroundColor: t.ramFill,
            borderWidth: 2,
            borderDash: [5, 4],
            fill: true,
            tension: 0.35,
            pointRadius: 0,
            pointHoverRadius: 4,
          },
        ],
      },
      options: {
        responsive: true,
        maintainAspectRatio: false,
        interaction: {
          mode: 'index',
          intersect: false,
        },
        animation: { duration: 200 },
        scales: {
          y: {
            min: 0,
            max: 100,
            border: { display: false },
            grid: { color: t.gridColor },
            ticks: {
              stepSize: 25,
              color: t.tickColor,
              font: { family: "'JetBrains Mono', monospace", size: 11 },
              callback: (val) => `${val}%`,
            },
          },
          x: {
            border: { display: false },
            grid: { display: false },
            ticks: {
              maxTicksLimit: 7,
              color: t.tickColor,
              font: { family: "'JetBrains Mono', monospace", size: 11 },
            },
          },
        },
        plugins: {
          legend: { display: false },
          tooltip: {
            backgroundColor: t.tooltipBg,
            titleColor: t.tooltipText,
            bodyColor: t.tooltipText,
            borderColor: t.tooltipBorder,
            borderWidth: 1,
            padding: 10,
            cornerRadius: 8,
            displayColors: true,
            callbacks: {
              label: (item) => ` ${item.dataset.label}: ${item.parsed.y}%`,
            },
          },
        },
      },
    });

    window.addEventListener('nusaserver:theme-changed', applyChartTheme);
  }

  function applyProgressColor(el, percent, defaultClass = '') {
    if (!el) return;
    el.classList.remove('ram', 'success', 'warning', 'danger');
    if (percent >= 85) el.classList.add('danger');
    else if (percent >= 65) el.classList.add('warning');
    else if (defaultClass) el.classList.add(defaultClass);
  }

  if (socket) {
    socket.on('system:metrics', (snap) => {
      const cpuEl = document.getElementById('metricCpuPercent');
      const cpuBar = document.getElementById('metricCpuBar');
      const cpuSub = document.getElementById('metricCpuSub');
      const chartCpu = document.getElementById('chartCpuReadout');
      if (cpuEl) cpuEl.textContent = `${snap.cpu.percent}%`;
      if (chartCpu) chartCpu.textContent = `${snap.cpu.percent}%`;
      if (cpuBar) {
        cpuBar.style.width = `${snap.cpu.percent}%`;
        cpuBar.parentElement?.setAttribute('aria-valuenow', String(snap.cpu.percent));
        applyProgressColor(cpuBar, snap.cpu.percent, '');
      }
      if (cpuSub) {
        if (snap.cpu.source === 'binary') {
          const rawPct = snap.cpu.rawPercent ?? 0;
          const maxRaw = snap.cpu.maxRawPercent || (snap.cpu.cores * 100);
          const topInfo = snap.cpu.topProcess
            ? ` · Puncak: ${snap.cpu.topProcess.comm} (${snap.cpu.topProcess.cpu}%)`
            : '';
          cpuSub.textContent = `${rawPct}% / ${maxRaw}%`;
          cpuSub.title = `Total ${rawPct}% dari ${maxRaw}%${topInfo}`;
        } else if (snap.cpu.source === 'windows-os') {
          cpuSub.textContent = `${snap.environment?.arch || 'x64'} · ${snap.cpu.cores} logical core`;
          cpuSub.title = `${snap.cpu.model || 'Windows CPU'} (${snap.cpu.cores} logical core)`;
        } else {
          cpuSub.textContent = `Load: ${snap.cpu.loadAvg.join(' / ')}`;
          cpuSub.title = `Load average: ${snap.cpu.loadAvg.join(' / ')}`;
        }
      }

      const ramEl = document.getElementById('metricRamPercent');
      const ramBar = document.getElementById('metricRamBar');
      const ramSub = document.getElementById('metricRamSub');
      const chartRam = document.getElementById('chartRamReadout');
      if (ramEl) ramEl.textContent = `${snap.ram.percent}%`;
      if (chartRam) chartRam.textContent = `${snap.ram.percent}%`;
      if (ramBar) {
        ramBar.style.width = `${snap.ram.percent}%`;
        ramBar.parentElement?.setAttribute('aria-valuenow', String(snap.ram.percent));
        applyProgressColor(ramBar, snap.ram.percent, 'ram');
      }
      if (ramSub) ramSub.textContent = `${snap.ram.usedText} / ${snap.ram.totalText}`;

      const stEl = document.getElementById('metricStoragePercent');
      const stBar = document.getElementById('metricStorageBar');
      const stSub = document.getElementById('metricStorageSub');
      if (stEl) stEl.textContent = `${snap.storage.percent}%`;
      if (stBar) {
        stBar.style.width = `${snap.storage.percent}%`;
        stBar.parentElement?.setAttribute('aria-valuenow', String(snap.storage.percent));
        applyProgressColor(stBar, snap.storage.percent, 'success');
      }
      if (stSub) stSub.textContent = `${snap.storage.usedText} / ${snap.storage.totalText}`;

      const instEl = document.getElementById('metricInstancesActive');
      const instBar = document.getElementById('metricInstancesBar');
      const upSysEl = document.getElementById('metricUptimeSystem');
      const upPanelEl = document.getElementById('metricUptimePanel');
      if (instEl) instEl.textContent = `${snap.instances.running} / ${snap.instances.total}`;
      if (instBar) {
        const pct = snap.instances.total > 0 ? Math.round((snap.instances.running / snap.instances.total) * 100) : 0;
        instBar.style.width = `${pct}%`;
        instBar.parentElement?.setAttribute('aria-valuenow', String(pct));
      }
      if (upSysEl) upSysEl.textContent = `OS Up: ${snap.uptime.systemText}`;
      if (upPanelEl) upPanelEl.textContent = `Panel ${snap.uptime.panelText}`;

      if (chart) {
        chart.data.labels.push(snap.label);
        chart.data.datasets[0].data.push(snap.cpu.percent);
        chart.data.datasets[1].data.push(snap.ram.percent);
        if (chart.data.labels.length > 30) {
          chart.data.labels.shift();
          chart.data.datasets[0].data.shift();
          chart.data.datasets[1].data.shift();
        }
        chart.update('none');
      }
    });
  }

  const quickWakeBtn = document.getElementById('quickWakeLockBtn');
  if (quickWakeBtn) {
    quickWakeBtn.addEventListener('click', async () => {
      const originalLabel = quickWakeBtn.textContent;
      try {
        quickWakeBtn.disabled = true;
        quickWakeBtn.setAttribute('aria-busy', 'true');
        quickWakeBtn.textContent = 'Mengaktifkan...';
        const res = await apiFetch('/api/system/wakelock', {
          method: 'POST',
          body: JSON.stringify({ enable: true }),
        });
        showToast(res.message || 'Wake-Lock diperbarui.', res.executed ? 'success' : 'warning');
      } catch (err) {
        showToast(err.message, 'error');
      } finally {
        quickWakeBtn.disabled = false;
        quickWakeBtn.removeAttribute('aria-busy');
        quickWakeBtn.textContent = originalLabel;
      }
    });
  }
});
