// --- Configuración de la Conexión Socket.IO ---
// Nota: En un entorno real, la URL del socket debe ser configurada.
// Aquí asumimos que corre en el mismo host.

const socket = (typeof io !== 'undefined') ? io() : null;
if (socket) {
  window.socket = socket;
} else {
  console.warn("Socket.IO client no disponible; continúa sin datos en tiempo real.");
}
// (amCharts removido)

// --- Resto de los scripts fuera del gráfico ---

let SOCKET_CONNECTED = false;

if (socket) {
  socket.on("connect", () => {
    SOCKET_CONNECTED = true;
    const el = document.getElementById("conn-status");
    if (el) {
      el.textContent = "Conectado";
      el.className = "text-green-600 font-bold";
    }
  });

  socket.on("disconnect", () => {
    SOCKET_CONNECTED = false;
    const el = document.getElementById("conn-status");
    if (el) {
      el.textContent = "Desconectado";
      el.className = "text-red-600 font-bold";
    }
    console.error("Desconectado del servidor SocketIO");
  });

  // Evento clave: recibe los datos emitidos desde Flask
  socket.on("update_data", (data) => {
    // Los módulos de ECharts se suscriben directamente al socket.
    // Opcionalmente también podemos despachar un evento propio
    try{
      const arr = (typeof data === 'string') ? JSON.parse(data) : data;
      if (Array.isArray(arr)) {
        window.dispatchEvent(new CustomEvent('siop_latest', { detail: arr }));
      }
    }catch(e){}
  });

  // Display para MANUAL: cuando el backend confirme la aplicación
  socket.on('manual_output_applied', (payload) => {
    try{
      const data = (typeof payload === 'string') ? JSON.parse(payload) : payload;
      const pct = Number(data?.percent);
      if (Number.isFinite(pct)) {
        showManualAppliedToast(pct);
        // reflejar inmediatamente
        const span = document.getElementById('ao01Value');
        if (span) span.textContent = Math.max(0, Math.min(100, pct)).toFixed(1) + ' %';
        const input = document.getElementById('ao01Input');
        if (input && document.activeElement !== input) input.value = pct.toFixed(1);
      }
    }catch(_){ }
  });
}

// Plan B: Polling si no hay socket o está desconectado
async function pollLatest() {
  try {
    if (SOCKET_CONNECTED) return; // si hay socket activo, no hacer polling
    const res = await fetch('/api/latest', { cache: 'no-store' });
    if (!res.ok) return;
    const json = await res.json();
    if (Array.isArray(json)) {
      window.dispatchEvent(new CustomEvent('siop_latest', { detail: json }));
    }
  } catch (e) {
    // silencioso
  }
}

setInterval(pollLatest, 3000);

// Semilla inicial para mostrar datos aunque el socket tarde en emitir
pollLatest();

// --- Control Manual AO-01 ---
window.applyManualControl = async function applyManualControl(){
  try{
    const mode = (window.modoControl||'').toUpperCase();
    if (mode !== 'MANUAL') { return; }
    const input = document.getElementById('ao01Input');
    if (!input) return;
    const raw = String(input.value||'').replace(',', '.');
    const val = Number(raw);
    if (!Number.isFinite(val)) { alert('Valor inválido'); return; }
    if (val < 0 || val > 100) { alert('El valor debe estar entre 0.0 y 100.0'); return; }
    // Usar endpoint del backend para MANUAL y que emita el display
    const res = await fetch('/api/manual/output', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ id: 'default', percent: val })
    });
    const json = await res.json().catch(()=>({success:false}));
    if (!res.ok || !json || json.success !== true){
      alert('No se pudo aplicar el valor manual');
      return;
    }
    // Reflejar inmediatamente en UI; socket actualizará el resto
    try{
      const span = document.getElementById('ao01Value');
      if (span && Number.isFinite(val)){
        const pct = Math.max(0, Math.min(100, val));
        span.textContent = pct.toFixed(1) + ' %';
      }
      if (input && document.activeElement !== input){
        input.value = val.toFixed(1);
      }
      showManualAppliedToast(val);
    }catch(_){ }
  }catch(e){
    // silencioso
  }
}

// Toast/Badge simple para mostrar "Aplicado X%" bajo el control manual
function showManualAppliedToast(percent){
  try{
    const host = document.getElementById('ao01ManualControls');
    if (!host) return;
    // Ensure relative positioning on host for absolute toast positioning
    if (getComputedStyle(host).position === 'static') {
      host.style.position = 'relative';
    }
    let toast = document.getElementById('manualAppliedToast');
    if (!toast){
      toast = document.createElement('div');
      toast.id = 'manualAppliedToast';
      toast.style.fontSize = '10px';
      toast.style.fontWeight = '600';
      toast.style.padding = '2px 6px';
      toast.style.borderRadius = '6px';
      toast.style.background = 'rgba(236, 254, 255, 0.95)';
      toast.style.color = '#0e7490';
      toast.style.boxShadow = '0 2px 6px rgba(0,0,0,0.10)';
      toast.style.position = 'absolute';
      toast.style.right = '2px';
      toast.style.bottom = '100%';
      toast.style.marginBottom = '4px';
      toast.style.pointerEvents = 'none';
      toast.style.zIndex = '50';
      host.appendChild(toast);
    }
    const pct = Math.max(0, Math.min(100, Number(percent)));
    toast.textContent = `Aplicado ${pct.toFixed(1)} %`;
    toast.style.opacity = '1';
    toast.style.transition = 'opacity 0.2s ease';
    clearTimeout(showManualAppliedToast._t);
    showManualAppliedToast._t = setTimeout(()=>{ try{ toast.style.opacity = '0'; }catch(_){} }, 1400);
  }catch(_){ }
}

// Sidebar collapse functionality del menu navbar
const sidebar = document.getElementById("sidebar");
const collapseBtn = document.getElementById("collapse-btn");
const sidebarTexts = document.querySelectorAll(".sidebar-text");
const dropdownArrows = document.querySelectorAll(".dropdown-arrow");
const mainContent = document.getElementById("dashboard-content");

collapseBtn.addEventListener("click", () => {
  const isCollapsed = sidebar.classList.toggle("w-64");
  sidebar.classList.toggle("w-16");
  collapseBtn.querySelector("svg").classList.toggle("rotate-180");

  sidebarTexts.forEach((text) => {
    text.classList.toggle("hidden", !isCollapsed);
  });
  dropdownArrows.forEach((arrow) => {
    // Ocultar las flechas de los dropdowns si está colapsado
    arrow.classList.toggle("hidden", sidebar.classList.contains("w-16"));
  });

  // Si se colapsa, asegurarse de que los submenús estén ocultos
  if (sidebar.classList.contains("w-16")) {
    document.querySelectorAll(".dropdown-content").forEach((content) => {
      content.classList.add("hidden");
    });
    document
      .querySelectorAll(".dropdown-btn svg:last-child")
      .forEach((arrow) => {
        arrow.classList.remove("rotate-180");
      });
  }

  // Ajustar margen del contenido principal según el ancho del sidebar para que no se tape
  if (mainContent) {
    // Overlay: no movemos el layout; quitamos márgenes dinámicos
    mainContent.style.marginLeft = "";
    // Si está colapsado, añade padding para que no se oculte el contenido tras las 4rem del sidebar
    const collapsed = sidebar.classList.contains("w-16");
    mainContent.style.paddingLeft = collapsed ? "4rem" : "";
  }
});

// Establecer margen inicial acorde al estado actual del sidebar
(function initMainMargin(){
  if (!mainContent || !sidebar) return;
  // Overlay inicial: sin margen para permitir superposición del sidebar
  mainContent.style.marginLeft = "";
  // Ajuste inicial: si arranca colapsado, deja 4rem de padding
  const collapsed = sidebar.classList.contains("w-16");
  mainContent.style.paddingLeft = collapsed ? "4rem" : "";
})();

// Dropdown functionality
const dropdownBtns = document.querySelectorAll(".dropdown-btn");

dropdownBtns.forEach((btn) => {
  btn.addEventListener("click", () => {
    // Solo abre/cierra si el sidebar no está colapsado
    if (!sidebar.classList.contains("w-16")) {
      const dropdownContent = btn.nextElementSibling;
      dropdownContent.classList.toggle("hidden");
      btn.querySelector(".dropdown-arrow").classList.toggle("rotate-180");
    }
  });
});

// Close sidebar when clicking outside (Auto-collapse)
document.addEventListener("click", (e) => {
  // Check if sidebar is expanded (w-64) and click is NOT inside sidebar
  if (sidebar && sidebar.classList.contains("w-64") && !sidebar.contains(e.target)) {
    // Trigger the collapse logic by clicking the toggle button
    if(collapseBtn) collapseBtn.click();
  }
});
