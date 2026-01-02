(function(){
  function setGauge(elId, labelId, value, max){
    const el = document.getElementById(elId);
    const lab = document.getElementById(labelId);
    if (!el || !lab) return;
    const v = Number(value);
    if (Number.isFinite(v)){
      const pct = Math.max(0, Math.min(100, (max > 0 ? (v / max * 100) : 0)));
      el.style.setProperty('--val', pct);
      lab.textContent = v.toFixed(1);
    }
  }

  async function fetchTag(tag){
    try{
      const res = await fetch(`/api/config/${encodeURIComponent(tag)}`, { cache:'no-store' });
      if(!res.ok) return null;
      const j = await res.json();
      if (j && j.found) return j.valor_actual;
    }catch(e){}
    return null;
  }

  async function poll(){
    const max3 = 100; // Ajusta si necesitas otro rango
    const max4 = 100;
    const v3 = await fetchTag('Test3');
    const v4 = await fetchTag('Test4');
    if (v3 != null) setGauge('gauge-test3','gauge-test3-value', v3, max3);
    if (v4 != null) setGauge('gauge-test4','gauge-test4-value', v4, max4);
  }

  try{
    if (window.socket){
      window.socket.on('update_data', (data)=>{
        try{
          const arr = JSON.parse(data) || [];
          let v3, v4;
          for(const r of arr){
            if(r && r.nombre === 'Test3') v3 = r.valor;
            if(r && r.nombre === 'Test4') v4 = r.valor;
          }
          if (v3 != null) setGauge('gauge-test3','gauge-test3-value', v3, 100);
          if (v4 != null) setGauge('gauge-test4','gauge-test4-value', v4, 100);
        }catch(e){}
      });
    }
  }catch(e){}

  poll();
  setInterval(poll, 3000);
})();