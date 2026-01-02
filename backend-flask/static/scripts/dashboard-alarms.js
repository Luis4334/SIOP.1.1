(function(){
  const host = document.getElementById('mini-alarm-status');
  if (!host) return;

  const state = { timer: null, inFlight: false, debounce: null };

  const statusTxt = (s) => {
    if (s === 100) return 'HH';
    if (s === 1) return 'H';
    if (s === 2) return 'L';
    if (s === 101) return 'LL';
    return 'Normal';
  };
  const badgeClass = (s) => {
    if (s === 'HH' || s === 'LL') return 'px-2 py-0.5 rounded text-xs font-semibold bg-red-100 text-red-700 border border-red-200';
    if (s === 'H' || s === 'L') return 'px-2 py-0.5 rounded text-xs font-semibold bg-yellow-100 text-yellow-700 border border-yellow-200';
    return 'px-2 py-0.5 rounded text-xs font-semibold bg-gray-100 text-gray-700 border border-gray-200';
  };

  function renderLoading(){
    host.innerHTML = `
      <div class="flex items-center justify-between">
        <h2 class="text-sm font-semibold text-gray-800">Estado de Alarmas</h2>
        <span class="text-xs text-gray-500">Actualizando…</span>
      </div>
      <div class="mt-2 text-sm text-gray-500">Cargando…</div>
    `;
  }

  function renderError(msg){
    host.innerHTML = `
      <div class="flex items-center justify-between">
        <h2 class="text-sm font-semibold text-gray-800">Estado de Alarmas</h2>
        <span class="text-xs text-red-600">Error</span>
      </div>
      <div class="mt-2 text-sm text-red-600">${msg}</div>
    `;
  }

  function renderRows(rows){
    const items = Array.isArray(rows) ? [...rows] : [];
    // Ordenar por nombre (fallback al Tag), case-insensitive
    items.sort((a,b) => {
      const an = (a?.Nombre ?? a?.Tag ?? '').toString().toLowerCase();
      const bn = (b?.Nombre ?? b?.Tag ?? '').toString().toLowerCase();
      if (an < bn) return -1; if (an > bn) return 1; return 0;
    });
    const htmlItems = items.map(r => {
      const st = statusTxt(r.Estatus);
      return `
        <a href="#/alarm-log" class="block border border-gray-200 rounded-md p-2 hover:border-indigo-300 hover:shadow-sm transition-colors">
          <div class="text-[12px] font-medium text-gray-800 truncate">${r.Nombre ?? r.Tag ?? '-'}</div>
          <div class="mt-1 flex items-center justify-between gap-2">
            <span class="text-[11px] text-gray-500 font-mono truncate">${r.Tag ?? '-'}</span>
            <span class="text-[11px] text-gray-500 font-mono">${(r.Valor_actual==null)?'-':Number(r.Valor_actual).toFixed(3)}</span>
          </div>
          <div class="mt-1">
            <span class="${badgeClass(st)}">${st}</span>
          </div>
        </a>`;
    }).join('');

    host.innerHTML = `
      <div class="flex flex-col h-full">
        <div class="flex items-center justify-between shrink-0 mb-1">
          <h2 class="text-xs font-bold text-gray-800">Estado de Alarmas</h2>
          <span class="text-[10px] text-gray-500">${items.length} tags</span>
        </div>
        <div class="flex-1 overflow-y-auto min-h-0">
          <div class="grid grid-cols-2 sm:grid-cols-4 md:grid-cols-6 lg:grid-cols-8 gap-2 pr-1">
            ${htmlItems || '<div class="text-xs text-gray-500">Sin datos</div>'}
          </div>
        </div>
      </div>
    `;
  }

  async function load(){
    if (state.inFlight) return; // evita solapamientos
    state.inFlight = true;
    try{
      const url = `/api/alarm_config?_=${Date.now()}`; // cache-buster
      const res = await fetch(url, { cache: 'no-store' });
      if(!res.ok) throw new Error(`HTTP ${res.status}`);
      const rows = await res.json();
      renderRows(rows);
    }catch(e){
      renderError('No se pudo cargar');
    } finally {
      state.inFlight = false;
    }
  }

  function requestRefresh(){
    if (state.debounce) clearTimeout(state.debounce);
    state.debounce = setTimeout(() => {
      if (!document.hidden) load();
    }, 150);
  }

  function start(){
    renderLoading();
    load();
    if (state.timer) clearInterval(state.timer);
    state.timer = setInterval(load, 1000);
  }

  document.addEventListener('visibilitychange', () => {
    if (document.hidden) {
      if (state.timer) { clearInterval(state.timer); state.timer = null; }
    } else {
      start();
    }
  });

  start();
  try{
    if (window.socket){
      window.socket.off && window.socket.off('update_data');
      window.socket.off && window.socket.off('alarm_notification');
      window.socket.on('update_data', function(){ requestRefresh(); });
      window.socket.on('alarm_notification', function(){ requestRefresh(); });
    }
  }catch(e){}
})();
