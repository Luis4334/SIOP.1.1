// Gauge de Temperatura (ECharts Offline)
// Requisitos:
// - Usa ECharts local (cargado en index.html)
// - Integra con Socket.IO: escucha 'update_data' y actualiza con Temperatura_C
// - Rango: 0–120 (0-80 verde, 80-100 amarillo, 100-120 rojo)

(function(){
  const CONTAINER_ID = 'gauge-temperatura';
  const TAG_NAME = 'Temperatura_C';
  const MIN = 0;
  const MAX = 120;

  // Esperar a que el DOM esté listo
  if (document.readyState === 'loading') {
    document.addEventListener('DOMContentLoaded', init);
  } else {
    init();
  }

  function init(){
    const el = document.getElementById(CONTAINER_ID);
    if (!el) return;

    if (typeof echarts === 'undefined') {
      console.error('[gauge_temp] ECharts no encontrado. Asegúrese de cargar vendor/echarts.min.js');
      return;
    }

    buildEchartsGauge(el);
  }

  function buildEchartsGauge(el){
    try{
      // Evitar instancias previas
      if (el.__echarts__) {
        try { el.__echarts__.dispose(); } catch(e){}
      }
      const chart = echarts.init(el);
      el.__echarts__ = chart;

      const radiusPct = '100%'; // Maximizar uso del espacio
      const option = {
        animation: true,
        grid: { left: 0, right: 0, top: 0, bottom: 0 },
        series: [{
          type: 'gauge',
          startAngle: 180,
          endAngle: 0,
          center: ['50%', '75%'], // Ajustado para semicírculo inferior
          radius: radiusPct,
          min: MIN,
          max: MAX,
          splitNumber: 6,
          axisLine: {
            lineStyle: {
              width: 14,
              color: [[80/120, '#10b981'], [100/120, '#f59e0b'], [1, '#ef4444']]
            }
          },
          axisTick: { show: false },
          splitLine: { show: false },
          axisLabel: { show: false },
          pointer: { length: '80%', width: 5, itemStyle: { color: 'auto' } },
          anchor: { show: true, showAbove: true, size: 8, itemStyle: { color: 'auto' } },
          detail: {
            formatter: (v) => `${v.toFixed(1)} °C`,
            fontSize: 22,
            offsetCenter: [0, '-20%'], 
            color: '#111827',
            fontWeight: 'bold'
          },
          title: { show: false },
          data: [{ value: 0 }]
        }]
      };
      chart.setOption(option);

      // ResizeObserver
      let ro = (typeof ResizeObserver !== 'undefined') ? new ResizeObserver(() => { try { chart.resize(); } catch(e){} }) : null;
      if (ro) ro.observe(el);

      // Listener Socket.IO
      function onUpdate(payload){
        try{
          const arr = (typeof payload === 'string') ? JSON.parse(payload) : payload;
          if (!Array.isArray(arr)) return;
          const found = arr.find(r => r && (r.nombre === TAG_NAME || r.tag === TAG_NAME));
          if (!found) return;
          const v = Number(found.valor);
          if (Number.isFinite(v)) {
            chart.setOption({ series: [{ data: [{ value: Math.max(MIN, Math.min(MAX, v)) }] }] });
          }
        }catch(e){}
      }

      try {
        const socket = (typeof window !== 'undefined') ? window.socket : null;
        if (socket && typeof socket.on === 'function') {
          socket.on('update_data', onUpdate);
        }
        window.addEventListener('siop_latest', (ev) => onUpdate(ev.detail));
      } catch(e){}

      // Cleanup
      window.addEventListener('beforeunload', () => {
        try { if (ro) ro.disconnect(); } catch(e){}
        try { if (el.__echarts__) el.__echarts__.dispose(); } catch(e){}
      });

    }catch(e){ console.warn('[gauge_temp] Error ECharts:', e); }
  }
})();
