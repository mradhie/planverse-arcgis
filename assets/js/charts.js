const Charts = (() => {
  const regs = [];
  Chart.defaults.color = '#8fa3bf';
  Chart.defaults.borderColor = '#223350';
  Chart.defaults.font.family = '"Segoe UI", Inter, system-ui, sans-serif';
  Chart.defaults.font.size = 11;
  Chart.defaults.animation = false;

  function mount(id, type) {
    const c = Chart.getChart(id);
    if (c) c.destroy();
    const ch = new Chart(document.getElementById(id), {
      type,
      options: { responsive: true, maintainAspectRatio: false },
    });
    setTimeout(() => { try { if (ch.canvas && ch.canvas.parentElement) ch.resize(); } catch (e) { /* ignore */ } }, 60);
    return ch;
  }

  const valueLabelPlugin = {
    id: 'valueLabels',
    afterDatasetsDraw(chart, args, opts) {
      if (!opts || !opts.show) return;
      const { ctx } = chart;
      chart.data.datasets.forEach((ds, di) => {
        const meta = chart.getDatasetMeta(di);
        meta.data.forEach((bar, i) => {
          const v = ds.data[i];
          if (v === null || v === undefined) return;
          const other = chart.data.datasets[1 - di];
          if (other && other.data[i] !== undefined && other.data[i] !== null && v < other.data[i]) return;
          ctx.save();
          ctx.fillStyle = '#e7edf7';
          ctx.font = '10px "Segoe UI", sans-serif';
          ctx.textAlign = 'left';
          ctx.fillText(String(Number.isInteger(v) ? v : Number(v.toFixed(1))), bar.x + 4, bar.y + 4);
          ctx.restore();
        });
      });
    },
  };
  Chart.register(valueLabelPlugin);

  function beforeAfter(canvasId, compare) {
    const labels = Object.values(compare).map(r => r.label.split(' (')[0]);
    const ch = mount(canvasId, 'bar');
    ch.data = {
      labels,
      datasets: [
        { label: 'BEFORE', data: Object.values(compare).map(r => r.before), backgroundColor: '#38bdf8', borderRadius: 4 },
        { label: 'AFTER', data: Object.values(compare).map(r => r.after), backgroundColor: '#ef4444', borderRadius: 4 },
      ],
    };
    ch.options = {
      responsive: true, maintainAspectRatio: false, indexAxis: 'y',
      plugins: {
        legend: { labels: { color: '#e7edf7' } },
        tooltip: {
          callbacks: {
            label: (c) => {
              const r = Object.values(compare)[c.dataIndex];
              const v = c.raw;
              const d = c.datasetIndex === 0 ? r.delta : null;
              return `${c.dataset.label}: ${v} ${r.unit}${d !== null && d !== 0 ? `  (Δ ${d > 0 ? '+' : ''}${d})` : ''}`;
            },
          },
        },
        valueLabels: { show: true },
      },
      scales: { x: { grid: { color: '#1a2a45' } }, y: { grid: { display: false } } },
    };
    ch.update();
  }

  function threeState(containerId, state0, state1, state2) {
    const container = document.getElementById(containerId);
    if (!container) return;
    const keys = ['green', 'impervious', 'uhi', 'runoff', 'traffic'];
    const titles = { green: 'GREEN COVERAGE', impervious: 'IMPERVIOUS', uhi: 'UHI / HEAT', runoff: 'PEAK RUNOFF', traffic: 'TRAFFIC' };
    container.innerHTML = keys.map(k => `
      <div class="mini-chart">
        <div class="mini-title">${titles[k]}</div>
        <div class="mini-canvas"><canvas id="ch-3s-${k}"></canvas></div>
      </div>`).join('');
    keys.forEach(k => {
      const ch = mount(`ch-3s-${k}`, 'bar');
      ch.data = {
        labels: ['CUR', 'PRO', 'OPT'],
        datasets: [{
          data: [state0.indicators[k].value, state1.compare[k].after, state2.compare[k].after],
          backgroundColor: ['#38bdf8', '#ef4444', '#22c55e'],
          borderRadius: 3,
        }],
      };
      ch.options = {
        responsive: true, maintainAspectRatio: false,
        plugins: { legend: { display: false }, valueLabels: { show: true } },
        scales: { x: { grid: { display: false }, ticks: { color: '#8fa3bf' } }, y: { grid: { color: '#1a2a45' } } },
      };
      ch.update();
    });
  }

  function weights(canvasId, weightsPct, labels) {
    const ch = mount(canvasId, 'bar');
    const keys = Object.keys(weightsPct);
    ch.data = {
      labels: keys.map(k => labels[k] || k),
      datasets: [{
        label: 'Weight %',
        data: keys.map(k => weightsPct[k]),
        backgroundColor: keys.map((_, i) => `hsl(${145 + i * 22}, 65%, 45%)`),
        borderRadius: 4,
      }],
    };
    ch.options = {
      indexAxis: 'y', responsive: true, maintainAspectRatio: false,
      plugins: { legend: { display: false } },
      scales: { x: { grid: { color: '#1a2a45' }, max: Math.max(30, Math.ceil(Math.max(...Object.values(weightsPct)) / 5) * 5) }, y: { grid: { display: false } } },
    };
    ch.update();
  }

  function landcover(canvasId, counts) {
    const ch = mount(canvasId, 'doughnut');
    const colors = (window.PVColors && window.PVColors.landcover) || {
      'Building': '#c0392b', 'Road / Impervious': '#7f8c8d', 'Other Impervious': '#95a5a6',
      'Tree Canopy': '#145a32', 'Vegetation': '#27ae60', 'Grass / Open': '#a9dfbf',
      'Agriculture': '#e6c14f', 'Bare Land': '#c8a165', 'Water': '#3498db',
    };
    ch.data = {
      labels: Object.keys(counts),
      datasets: [{
        data: Object.values(counts),
        backgroundColor: Object.keys(counts).map(k => colors[k]),
        borderColor: '#0a1120', borderWidth: 2,
      }],
    };
    ch.options = {
      responsive: true, maintainAspectRatio: false,
      plugins: { legend: { position: 'bottom', labels: { color: '#e7edf7', boxWidth: 10, font: { size: 10 } } } },
    };
    ch.update();
  }

  return { beforeAfter, threeState, weights, landcover };
})();
