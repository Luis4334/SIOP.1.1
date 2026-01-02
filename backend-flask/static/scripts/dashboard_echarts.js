// Dashboard con Apache ECharts: Soporte Híbrido (Single Chart para Monitoreo, Grid 2x2 para Trends)
// - Sin frameworks, solo vanilla JS
// - Modo offline usando vendor/echarts.min.js (local)
// - Se integra con Socket.IO: escucha 'update_data'

(function(){
  const MAX_POINTS = 2000;
  
  // 1. Configuración para el Chart Único (Monitoreo)
  const SINGLE_CHART_ID = 'realTimeChartDiv';
  // Definimos qué tags van al gráfico principal. Por defecto TODOS los de interés.
  const SINGLE_CHART_TAGS = [
    { label: 'Presion_Bar', keys: ['Presion_Bar','presion bar','presionbar'] },
    { label: 'Flujo_LPM', keys: ['Flujo_LPM','flujo lpm','flujolpm'] },
    { label: 'test 1', keys: ['test 1','Test1'] },
    { label: 'test 2', keys: ['test 2','Test2'] },
    { label: 'test 3', keys: ['test 3','Test3'] },
    { label: 'test 4', keys: ['test 4','Test4'] },
    { label: 'test 5', keys: ['test 5','Test5'] }
  ];

  // 2. Configuración para el Grid 2x2 (Trend View)
  const CHART_GROUPS = [
    {
      id: 'trendChart1',
      tags: [
        { label: 'test 1', keys: ['test 1','Test1'] },
        { label: 'test 2', keys: ['test 2','Test2'] }
      ]
    },
    {
      id: 'trendChart2',
      tags: [
        { label: 'test 3', keys: ['test 3','Test3'] },
        { label: 'test 4', keys: ['test 4','Test4'] }
      ]
    },
    {
      id: 'trendChart3',
      tags: [
        { label: 'Presion_Bar', keys: ['Presion_Bar','presion bar','presionbar'] },
        { label: 'Flujo_LPM', keys: ['Flujo_LPM','flujo lpm','flujolpm'] }
      ]
    },
    {
      id: 'trendChart4',
      tags: [
        { label: 'test 5', keys: ['test 5','Test5'] },
      ]
    }
  ];

  const COLOR_PALETTE = ['#2563eb','#16a34a','#ef4444','#a855f7','#f59e0b','#0ea5e9','#64748b'];

  // Cache global de instancias de charts { id, chart, tags }
  let chartsInstances = [];
  
  // Cache de datos: map label -> array de puntos
  const seriesData = new Map();

  // Inicializar mapa de datos vacío para TODOS los tags posibles
  const ALL_TAGS = [...SINGLE_CHART_TAGS]; 
  // (Nota: CHART_GROUPS usa subset de estos tags, así que cubrimos todo con SINGLE_CHART_TAGS si contiene todo)
  ALL_TAGS.forEach(t => {
    if(!seriesData.has(t.label)) seriesData.set(t.label, []);
  });

  // Flag para saber si ya cargamos histórico
  let historicalLoaded = false;

  // Esperar DOM listo
  if (document.readyState === 'loading') {
    document.addEventListener('DOMContentLoaded', init);
  } else {
    init();
  }

  // init se puede llamar múltiples veces (e.g. desde SPA)
  async function init(){
    if (typeof echarts === 'undefined') {
      console.warn('[ECharts] echarts no disponible. Asegúrese de cargar vendor/echarts.min.js');
      return;
    }

    // Cargar histórico solo una vez
    if (!historicalLoaded) {
      const historicalMap = await loadHistoricalData();
      ALL_TAGS.forEach(tag => {
        const historicalKey = Object.keys(historicalMap||{}).find(k => tag.keys.some(sk => norm(sk) === norm(k)));
        if (historicalKey && Array.isArray(historicalMap[historicalKey])) {
          seriesData.set(tag.label, historicalMap[historicalKey]);
        }
      });
      historicalLoaded = true;
    }

    // 1. Intentar inicializar Single Chart (Monitoreo)
    initSingleChart();

    // 2. Intentar inicializar Grid Charts (Trend View)
    initGridCharts();
    
    // Configurar listeners globales solo una vez
    if (!window._trendListenersSet) {
      setupGlobalListeners();
      window._trendListenersSet = true;
    }
  }

  function initSingleChart() {
    const el = document.getElementById(SINGLE_CHART_ID);
    if (!el) return; // No estamos en vista Monitoreo
    
    // Si ya existe instancia ahí, no reinicializar salvo que esté disposed
    const existing = echarts.getInstanceByDom(el);
    if (existing) return; 

    // Crear instancia
    const chart = echarts.init(el);
    // Registrar en nuestra lista
    chartsInstances.push({ id: SINGLE_CHART_ID, chart, tags: SINGLE_CHART_TAGS, isSingle: true });

    const option = makeLineOption(SINGLE_CHART_TAGS.map(t => t.label), 999);
    option.series = SINGLE_CHART_TAGS.map((tag, i) => ({
      name: tag.label,
      type: 'line',
      showSymbol: false,
      smooth: true,
      lineStyle: { width: 2 },
      itemStyle: { color: COLOR_PALETTE[i % COLOR_PALETTE.length] },
      data: seriesData.get(tag.label)
    }));
    // Single chart lleva dataZoom slider
    option.dataZoom = [
        { type: 'inside', throttle: 50 },
        { type: 'slider', height: 22, bottom: 24, brushSelect: false }
    ];
    // Ajustar grid para slider
    option.grid.bottom = 60; 

    chart.setOption(option);
  }

  function initGridCharts() {
    CHART_GROUPS.forEach((group, groupIndex) => {
      const el = document.getElementById(group.id);
      if (!el) return; // No estamos en vista Trend Grid

      const existing = echarts.getInstanceByDom(el);
      if (existing) return;

      const chart = echarts.init(el);
      chartsInstances.push({ id: group.id, chart, tags: group.tags, isGrid: true });

      const option = makeLineOption(group.tags.map(t => t.label), groupIndex);
      option.series = group.tags.map((tag, i) => ({
        name: tag.label,
        type: 'line',
        showSymbol: false,
        smooth: true,
        lineStyle: { width: 2 },
        itemStyle: { color: COLOR_PALETTE[(groupIndex * 2 + i) % COLOR_PALETTE.length] },
        data: seriesData.get(tag.label)
      }));
      // Grid charts solo dataZoom inside
      option.dataZoom = [{ type: 'inside', throttle: 50 }];

      chart.setOption(option);
    });
  }

  function resizeAllCharts() {
    chartsInstances.forEach(item => {
      // Verificar si el elemento sigue en DOM antes de resize
      if (document.body.contains(item.chart.getDom())) {
         try { item.chart.resize(); } catch(e){}
      }
    });
  }
  window.resizeAllCharts = resizeAllCharts;

  function setupGlobalListeners() {
    window.addEventListener('resize', resizeAllCharts);

    try{
      const socket = (typeof window !== 'undefined') ? window.socket : null;
      if (socket && typeof socket.on === 'function') {
        socket.on('update_data', (payload) => {
          let arr = null;
          try { arr = (typeof payload === 'string') ? JSON.parse(payload) : payload; } catch(_) {}
          processArr(arr);
        });
      }
    }catch(e){ console.warn('[ECharts] No se pudo suscribir a Socket.IO', e); }

    window.addEventListener('siop_latest', (ev) => {
      try { processArr(ev.detail); } catch(_) {}
    });
  }

  function processArr(arr){
    if (!Array.isArray(arr)) return;
    const nowTs = Date.now();
    let dataChanged = false;

    // Actualizar buffers de datos (todos los tags conocidos)
    ALL_TAGS.forEach(tag => {
      const found = arr.find(r => r && tag.keys.some(k => norm(r.nombre||r.tag) === norm(k)));
      if (!found) return;
      
      const val = Number(found.valor);
      if (!Number.isFinite(val)) return;

      const buf = seriesData.get(tag.label);
      if(buf) {
          buf.push([nowTs, val]);
          if (buf.length > MAX_POINTS) buf.shift();
          dataChanged = true;
      }
    });

    if (!dataChanged) return;

    // Limpiar chartsInstances de instancias muertas (elementos removidos del DOM por SPA routing)
    chartsInstances = chartsInstances.filter(item => {
        const dom = item.chart.getDom();
        if (!document.body.contains(dom)) {
            item.chart.dispose();
            return false;
        }
        return true;
    });

    // Actualizar instancias vivas
    chartsInstances.forEach((item, idx) => {
      // Recalcular series para setOption
      // Dependiendo si es single chart o grid, usa distintos item styles
      const groupIndex = item.isGrid ? CHART_GROUPS.findIndex(g => g.id === item.id) : 0;
      const baseColorIdx = item.isGrid ? groupIndex * 2 : 0;

      const newSeries = item.tags.map((tag, i) => ({
        name: tag.label,
        type: 'line', 
        data: seriesData.get(tag.label),
        itemStyle: { color: COLOR_PALETTE[(baseColorIdx + i) % COLOR_PALETTE.length] }
      }));

      item.chart.setOption({
        series: newSeries,
        xAxis: [{ minInterval: 1000 }]
      }, false, true);
    });
  }

  function makeLineOption(seriesNames, groupIndex){
    return {
      animation: false,
      grid: { left: 35, right: 15, top: 30, bottom: 25 },
      legend: { show: true, top: 0, textStyle: { fontSize: 10 }, selectedMode: 'multiple' },
      tooltip: { trigger: 'axis', axisPointer: { type: 'cross' }, confine: true },
      xAxis: [{ 
        type: 'time', 
        boundaryGap: false, 
        axisLabel: { show: true, fontSize: 9, formatter: '{HH}:{mm}' }, 
        splitLine: { show: false }
      }],
      yAxis: [{ 
        type: 'value', 
        axisLabel: { fontSize: 9 }, 
        splitLine: { show: true, lineStyle: { color: '#f3f4f6' } } 
      }],
      series: []
    };
  }

  function setTrendRange(kind){
    try{
      const now = Date.now();
      const ranges = {
        month: 30*24*3600*1000,
        week: 7*24*3600*1000,
        day: 24*3600*1000,
        hour: 3600*1000,
        second: 1000*30 
      };
      const delta = ranges[kind] || ranges.day;
      
      chartsInstances.forEach(item => {
        // Para charts con slider visible (single), hay que mantenerlo visible.
        // Pero ChartsInstances mezcla tipos.
        // Simple: actualizamos range start/end.
        item.chart.setOption({
            dataZoom: [
                { type: 'inside', startValue: now - delta, endValue: now }
                // Si el chart tiene slider (definido en initSingleChart), setOption lo respeta si no lo sobreescribimos explícitamente a 'show:false'
            ]
        });
      });
    }catch(e){}
  }

  window.setTrendRange = setTrendRange;
  window.addEventListener('trend_filter', (ev) => {
    try{ if (ev && ev.detail && ev.detail.type) setTrendRange(ev.detail.type); } catch(_){}
  });

  function norm(s){ return String(s||'').toLowerCase().replace(/\s+/g,'').replace(/_/g,''); }

  async function loadHistoricalData() {
    console.log('[ECharts] Iniciando carga de histórico...');
    try {
      const res = await fetch('/api/trends/historical', { cache: 'no-store' });
      if (!res.ok) return {};
      return await res.json();
    } catch (e) {
      console.error(e);
      return {};
    }
  }

  // API publica para reinicializar si hace falta (SPA nav)
  window.initTrend = window.initTrend || function(){ try { init(); } catch(_){} };

})();
