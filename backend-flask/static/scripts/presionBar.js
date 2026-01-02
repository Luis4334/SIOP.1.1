// Actualiza el valor mostrado de Presion_Bar desde configuracion_actual
(function () {
  const el = document.getElementById('presionBarValue');
  async function loadPresionBar() {
    try {
      const res = await fetch('/api/config/Presion_Bar', { cache: 'no-store' });
      if (!res.ok) throw new Error('HTTP ' + res.status);
      const data = await res.json();
      if (data && data.found) {
        const val = typeof data.valor_actual === 'number' ? data.valor_actual : parseFloat(data.valor_actual);
        if (!Number.isNaN(val)) {
          el.textContent = val.toFixed(3);
          return;
        }
      }
      el.textContent = '—';
    } catch (e) {
      el.textContent = '—';
    }
  }
  if (el) {
    loadPresionBar();
    setInterval(loadPresionBar, 2000);
  }
})();
