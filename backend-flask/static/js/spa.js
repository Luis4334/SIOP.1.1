const { createApp, ref, computed, onMounted } = Vue;
const { createRouter, createWebHashHistory } = VueRouter;

const Home = {
  template: `
    <div class="space-y-3">
      <p class="text-gray-600">Bienvenido. Usa los botones superiores para navegar.</p>
      <div class="grid grid-cols-1 md:grid-cols-2 gap-3">
        <div class="border border-gray-200 rounded-lg p-4">
          <h3 class="font-semibold text-gray-800">Acceso rápido</h3>
          <p class="text-sm text-gray-500">Ir a reportes de ejemplo</p>
          <a href="#/reports" class="inline-flex mt-2 px-3 py-2 bg-indigo-600 text-white rounded-lg text-sm font-medium hover:bg-indigo-700">Ver reportes</a>
        </div>
        <div class="border border-gray-200 rounded-lg p-4">
          <h3 class="font-semibold text-gray-800">Siguiente paso</h3>
          <p class="text-sm text-gray-500">Integraremos datos reales de tu backend.</p>
          <button class="mt-2 px-3 py-2 bg-gray-800 text-white rounded-lg text-sm font-medium">Info</button>
        </div>
      </div>
      <div>
        <a href="#/logout" class="inline-flex mt-2 px-3 py-2 bg-gray-200 text-gray-800 rounded-lg text-sm font-medium hover:bg-gray-300">Cerrar sesión</a>
      </div>
    </div>
  `,
};

const Login = {
  setup(){
    const username = ref('');
    const password = ref('');
    const error = ref('');
    const loading = ref(false);
    const submit = async () => {
      error.value=''; loading.value=true;
      try{
        const res = await fetch('/api/login',{ method:'POST', headers:{'Content-Type':'application/json'}, body: JSON.stringify({ username: username.value, password: password.value })});
        const j = await res.json().catch(()=>({}));
        if(!res.ok){ throw new Error(j.msg || `HTTP ${res.status}`); }
        location.hash = '#/reports';
      }catch(e){ error.value = e.message || 'Error de autenticación'; }
      finally{ loading.value=false; }
    };
    return { username, password, error, loading, submit };
  },
  template: `
    <div class="max-w-sm mx-auto space-y-4">
      <h2 class="text-lg font-semibold text-gray-800">Iniciar sesión</h2>
      <input class="w-full border border-gray-300 rounded-lg px-3 py-2 text-sm" placeholder="Usuario" v-model="username" />
      <input class="w-full border border-gray-300 rounded-lg px-3 py-2 text-sm" placeholder="Contraseña" type="password" v-model="password" />
      <button class="w-full px-3 py-2 bg-indigo-600 text-white rounded-lg text-sm font-medium hover:bg-indigo-700 disabled:opacity-60" :disabled="loading || !username || !password" @click="submit">{{ loading?'Entrando…':'Entrar' }}</button>
      <p v-if="error" class="text-sm text-red-600">{{ error }}</p>
    </div>
  `
};

const Logout = {
  mounted(){
    this.$router.replace('/login');
  },
  template: `<div class="text-sm text-gray-600">Cerrando sesión…</div>`
};

// Vista de Tendencia (ECharts) reutilizando dashboard_echarts.js
const TrendView = {
  mounted(){
    try{
      // Invoca inicialización de ECharts si el script la expone; si no, intenta direct init tras un breve delay
      if (window.initTrend) {
        window.initTrend();
      } else {
        setTimeout(()=>{ if (window.initTrend) window.initTrend(); }, 200);
      }
    }catch(e){}
  },
  beforeUnmount(){
    try{
      if (window.echarts){
        const lineEl = document.getElementById('trendChartDiv');
        if (lineEl){ const inst = echarts.getInstanceByDom(lineEl); if (inst) inst.dispose(); }
      }
    }catch(e){}
  },
  methods: {
    setRange(type) {
      if (typeof window.setTrendRange === 'function') {
        window.setTrendRange(type);
      }
    }
  },
  template: `
    <div class="space-y-2 flex flex-col">
      <div class="flex items-center justify-between mb-2 border-b pb-1 shrink-0">
        <h2 class="text-lg font-semibold text-gray-800">Tendencias en Tiempo Real</h2>
        <div class="flex gap-2">
          <button @click="setRange('month')" class="px-2 py-1 text-xs rounded-md bg-gray-100 hover:bg-gray-200 border">Mes</button>
          <button @click="setRange('week')" class="px-2 py-1 text-xs rounded-md bg-gray-100 hover:bg-gray-200 border">Semana</button>
          <button @click="setRange('day')" class="px-2 py-1 text-xs rounded-md bg-gray-100 hover:bg-gray-200 border">Día</button>
          <button @click="setRange('hour')" class="px-2 py-1 text-xs rounded-md bg-gray-100 hover:bg-gray-200 border">Hora</button>
          <button @click="setRange('second')" class="px-2 py-1 text-xs rounded-md bg-gray-100 hover:bg-gray-200 border">Seg</button>
        </div>
      </div>
      <div class="bg-white border border-gray-200 rounded-xl shadow-inner w-full min-h-0">
         <div class="w-full h-[75vh] grid grid-cols-2 grid-rows-2">
            <div class="relative border-r border-b border-gray-200">
              <div id="trendChart1" class="absolute inset-0 w-full h-full"></div>
            </div>
            <div class="relative border-b border-gray-200">
              <div id="trendChart2" class="absolute inset-0 w-full h-full"></div>
            </div>
            <div class="relative border-r border-gray-200">
               <div id="trendChart3" class="absolute inset-0 w-full h-full"></div>
            </div>
            <div class="relative">
               <div id="trendChart4" class="absolute inset-0 w-full h-full"></div>
            </div>
         </div>
      </div>
    </div>
  `
};

// Configuración de alarmas (sin build, inline)
const AlarmConfig = {
  data(){ return { rows: [], msg: '', ok: true } },
  async mounted(){ await this.load(); },
  methods: {
    async load(){
      try { const r = await fetch('/api/alarm_config'); this.rows = await r.json(); }
      catch(e){ this.msg='Error cargando configuración'; this.ok=false; }
    },
    async save(){
      try{
        const payload = this.rows.map(r => ({ Tag:r.Tag, Nombre:r.Nombre, HH_100:r.HH_100, H_1:r.H_1, L_2:r.L_2, LL_101:r.LL_101 }));
        const r = await fetch('/api/alarm_config',{ method:'POST', headers:{'Content-Type':'application/json'}, body: JSON.stringify(payload) });
        const j = await r.json();
        this.ok = !!j.success; this.msg = j.success ? 'Configuración guardada' : (j.message || 'Error al guardar');
        if (j.success) this.load();
      } catch(e){ this.ok=false; this.msg='Error de red al guardar'; }
    },
    fmt(v){ return (v==null)?'-':Number(v).toFixed(3); },
    statusTxt(s){ if(s===100)return'HH'; if(s===1)return'H'; if(s===2)return'L'; if(s===101)return'LL'; return'Normal'; },
    badgeClass(s){ if(s===100||s===101)return'px-2 py-1 rounded text-white bg-red-600 text-xs';
                   if(s===1||s===2)return'px-2 py-1 rounded text-white bg-yellow-600 text-xs';
                   return'px-2 py-1 rounded bg-gray-200 text-gray-700 text-xs'; },
  },
  computed: {
    canEdit(){ return true; }
  },
  template: `
    <div class="space-y-4">
      <div class="flex items-center justify-between">
        <h2 class="text-lg font-semibold text-gray-800">Configuración de Alarmas</h2>
        <button v-if="canEdit" @click="save" class="px-3 py-2 bg-indigo-600 text-white rounded-md text-sm hover:bg-indigo-700">Guardar</button>
      </div>
      <div class="overflow-x-auto">
        <table class="min-w-full text-sm border border-gray-200 rounded-lg">
          <thead class="bg-gray-50">
            <tr>
              <th class="px-3 py-2 text-left">Tag</th>
              <th class="px-3 py-2 text-left">Nombre</th>
              <th class="px-3 py-2 text-right">HH_100</th>
              <th class="px-3 py-2 text-right">H_1</th>
              <th class="px-3 py-2 text-right">L_2</th>
              <th class="px-3 py-2 text-right">LL_101</th>
              <th class="px-3 py-2 text-right">Valor</th>
              <th class="px-3 py-2 text-left">Estatus</th>
            </tr>
          </thead>
          <tbody>
            <tr v-for="row in rows" :key="row.Tag" class="border-t">
              <td class="px-3 py-2 font-mono">{{ row.Tag }}</td>
              <td class="px-3 py-2"><input v-model="row.Nombre" type="text" class="w-44 border rounded px-2 py-1 text-sm"/></td>
              <td class="px-3 py-2 text-right"><input v-model.number="row.HH_100" type="number" step="any" class="w-24 border rounded px-2 py-1 text-right"/></td>
              <td class="px-3 py-2 text-right"><input v-model.number="row.H_1" type="number" step="any" class="w-24 border rounded px-2 py-1 text-right"/></td>
              <td class="px-3 py-2 text-right"><input v-model.number="row.L_2" type="number" step="any" class="w-24 border rounded px-2 py-1 text-right"/></td>
              <td class="px-3 py-2 text-right"><input v-model.number="row.LL_101" type="number" step="any" class="w-24 border rounded px-2 py-1 text-right"/></td>
              <td class="px-3 py-2 text-right font-mono">{{ fmt(row.Valor_actual) }}</td>
              <td class="px-3 py-2"><span :class="badgeClass(row.Estatus)">{{ statusTxt(row.Estatus) }}</span></td>
            </tr>
          </tbody>
        </table>
      </div>
      <p v-if="msg" class="text-sm" :class="ok ? 'text-green-600' : 'text-red-600'">{{ msg }}</p>
    </div>
  `,
};

// Log de alarmas (histórico)
const AlarmLog = {
  data(){ 
    return { 
      loading: false,
      error: null,
      rows: [],
      selectedRows: new Set(),
      selectAll: false,
      page: 1,
      pageSize: 10,
      filters: {
        tag: '',
        status: '',
        start_date: '',
        end_date: '',
        start_time: '',
        end_time: ''
      }
    }; 
  },
  computed: {
    total(){
      return this.rows.length;
    },
    totalPages(){
      return Math.max(1, Math.ceil(this.total / this.pageSize));
    },
    pagedRows(){
      const p = Math.min(Math.max(1, this.page), this.totalPages);
      const startIdx = (p - 1) * this.pageSize;
      return this.rows.slice(startIdx, startIdx + this.pageSize);
    }
  },
  methods: {
    buildDateTime(d, t, endOfDay=false) {
      if (!d) return '';
      if (t) return `${d} ${t}:00`;
      return endOfDay ? `${d} 23:59:59` : `${d} 00:00:00`;
    },
    async removeAll() {
      if (!confirm('¿Está seguro que desea eliminar TODOS los registros de alarma? Esta acción no se puede deshacer.')) {
        return;
      }
      
      try {
        this.loading = true;
        const response = await fetch('/api/remove_all_alarms', {
          method: 'POST',
          headers: {
            'Content-Type': 'application/json',
          }
        });
        
        if (!response.ok) {
          throw new Error('Error al eliminar todos los registros');
        }
        
        // Recargar los datos
        await this.load();
        this.selectedRows.clear();
        this.selectAll = false;
        
      } catch (e) {
        console.error('Error eliminando todos los registros:', e);
        alert('Error al eliminar todos los registros: ' + e.message);
      } finally {
        this.loading = false;
      }
    },
    
    formatDateTime(dateTimeStr) {
      return dateTimeStr || '-';
    },
    
    toggleSelectAll() {
      if (this.selectAll) {
        this.rows.forEach(row => this.selectedRows.add(row.ID));
      } else {
        this.selectedRows.clear();
      }
    },
    
    toggleRowSelection(id) {
      if (this.selectedRows.has(id)) {
        this.selectedRows.delete(id);
      } else {
        this.selectedRows.add(id);
      }
      this.selectAll = this.selectedRows.size === this.rows.length;
    },
    
    async removeSelected() {
      if (this.selectedRows.size === 0) return;
      
      if (!confirm(`¿Está seguro que desea eliminar ${this.selectedRows.size} registro(s) seleccionado(s)?`)) {
        return;
      }
      
      try {
        this.loading = true;
        const response = await fetch('/api/remove_alarms', {
          method: 'POST',
          headers: {
            'Content-Type': 'application/json',
          },
          body: JSON.stringify({
            ids: Array.from(this.selectedRows)
          })
        });
        
        if (!response.ok) {
          throw new Error('Error al eliminar los registros');
        }
        
        // Recargar los datos
        await this.load();
        this.selectedRows.clear();
        this.selectAll = false;
        
      } catch (e) {
        console.error('Error eliminando registros:', e);
        alert('Error al eliminar los registros: ' + e.message);
      } finally {
        this.loading = false;
      }
    },
    
    async load() {
      try {
        this.loading = true;
        this.error = null;

        // Construir URL con parámetros de filtro
        const params = new URLSearchParams();
        if (this.filters.tag) params.append('tag', this.filters.tag);
        if (this.filters.status) params.append('status', this.filters.status);
        const startDT = this.buildDateTime(this.filters.start_date, this.filters.start_time, false);
        const endDT = this.buildDateTime(this.filters.end_date, this.filters.end_time || (this.filters.start_time && !this.filters.end_date ? this.filters.start_time : ''), true);
        if (startDT) params.append('start', startDT);
        if (endDT) params.append('end', endDT);

        const url = `/api/alarm_log?${params.toString()}`;
        const response = await fetch(url, { 
          headers: { 'Cache-Control': 'no-cache' } 
        });
        
        if (!response.ok) {
          throw new Error('Error al cargar el registro de alarmas');
        }
        
        const result = await response.json();
        
        if (result.success) {
          this.rows = result.data || [];
          // Limpiar selecciones al cargar nuevos datos
          this.selectedRows.clear();
          this.selectAll = false;
          this.page = 1;
        } else {
          throw new Error(result.message || 'Error desconocido');
        }
      } catch (e) {
        console.error('Error cargando registro de alarmas:', e);
        this.error = e.message || 'Error al cargar el registro de alarmas';
      } finally {
        this.loading = false;
      }
    },
    resetFilters() {
      this.filters = {
        tag: '',
        status: '',
        start_date: '',
        end_date: '',
        start_time: '',
        end_time: ''
      };
      this.load();
    },

    exportExcel() {
      try {
        const params = new URLSearchParams();
        if (this.filters.tag) params.append('tag', this.filters.tag);
        if (this.filters.status) params.append('status', this.filters.status);
        const startDT = this.buildDateTime(this.filters.start_date, this.filters.start_time, false);
        const endDT = this.buildDateTime(this.filters.end_date, this.filters.end_time || (this.filters.start_time && !this.filters.end_date ? this.filters.start_time : ''), true);
        if (startDT) params.append('start', startDT);
        if (endDT) params.append('end', endDT);
        const url = `/api/alarm_history/export?${params.toString()}`;
        window.location.href = url;
      } catch (e) {
        console.error('Error iniciando descarga de Excel:', e);
      }
    }
  },
  async mounted(){
    await this.load();
    this._tm = setInterval(() => this.load(), 5000); // Actualizar cada 5 segundos
  },
  beforeUnmount(){ 
    if (this._tm) clearInterval(this._tm); 
  },
  template: `
    <div class="space-y-4">
      <div class="flex flex-col md:flex-row md:items-center md:justify-between gap-4">
        <div class="flex items-center gap-4">
          <h2 class="text-lg font-semibold text-gray-800">Histórico de Alarmas</h2>
          <div class="flex gap-2">
            <button 
              @click="removeSelected" 
              :disabled="selectedRows.size === 0"
              class="px-3 py-1.5 bg-red-600 text-white text-sm font-medium rounded-md hover:bg-red-700 disabled:opacity-50 disabled:cursor-not-allowed transition-colors"
            >
              Eliminar seleccionados ({{ selectedRows.size }})
            </button>
            <button 
              @click="removeAll" 
              :disabled="loading || rows.length === 0"
              class="px-3 py-1.5 bg-red-800 text-white text-sm font-medium rounded-md hover:bg-red-900 disabled:opacity-50 disabled:cursor-not-allowed transition-colors"
            >
              Eliminar todo
            </button>
            <button
              @click="exportExcel"
              class="px-3 py-1.5 bg-green-600 text-white text-sm font-medium rounded-md hover:bg-green-700 transition-colors"
            >
              Descargar Reporte de alarmas
            </button>
          </div>
        </div>
        
        <!-- Filtros -->
        <div class="flex flex-wrap gap-2 items-end">
          <div class="flex-1 min-w-[120px]">
            <label class="block text-sm font-medium text-gray-700 mb-1">Tag</label>
            <input v-model="filters.tag" @change="load" type="text" placeholder="Filtrar por tag" 
                   class="w-full px-3 py-1.5 border border-gray-300 rounded-md text-sm shadow-sm focus:outline-none focus:ring-1 focus:ring-indigo-500">
          </div>
          
          <div class="flex-1 min-w-[120px]">
            <label class="block text-sm font-medium text-gray-700 mb-1">Estado</label>
            <select v-model="filters.status" @change="load" 
                    class="w-full px-3 py-1.5 border border-gray-300 rounded-md text-sm shadow-sm focus:outline-none focus:ring-1 focus:ring-indigo-500">
              <option value="">Todos</option>
              <option value="Activo">Activo</option>
              <option value="Inactivo">Inactivo</option>
            </select>
          </div>
          
          <div class="flex-1 min-w-[150px]">
            <label class="block text-sm font-medium text-gray-700 mb-1">Desde</label>
            <input v-model="filters.start_date" @change="load" type="date" 
                   class="w-full px-3 py-1.5 border border-gray-300 rounded-md text-sm shadow-sm focus:outline-none focus:ring-1 focus:ring-indigo-500">
          </div>
          <div class="flex-1 min-w-[120px]">
            <label class="block text-sm font-medium text-gray-700 mb-1">Hora desde</label>
            <input v-model="filters.start_time" @change="load" type="time" 
                   class="w-full px-3 py-1.5 border border-gray-300 rounded-md text-sm shadow-sm focus:outline-none focus:ring-1 focus:ring-indigo-500">
          </div>
          
          <div class="flex-1 min-w-[150px]">
            <label class="block text-sm font-medium text-gray-700 mb-1">Hasta</label>
            <input v-model="filters.end_date" @change="load" type="date" 
                   class="w-full px-3 py-1.5 border border-gray-300 rounded-md text-sm shadow-sm focus:outline-none focus:ring-1 focus:ring-indigo-500">
          </div>
          <div class="flex-1 min-w-[120px]">
            <label class="block text-sm font-medium text-gray-700 mb-1">Hora hasta</label>
            <input v-model="filters.end_time" @change="load" type="time" 
                   class="w-full px-3 py-1.5 border border-gray-300 rounded-md text-sm shadow-sm focus:outline-none focus:ring-1 focus:ring-indigo-500">
          </div>
          
          <button @click="resetFilters" 
                  class="px-3 py-1.5 bg-gray-200 text-gray-700 text-sm font-medium rounded-md hover:bg-gray-300 transition-colors">
            Limpiar
          </button>
        </div>
      </div>
      
      <!-- Mensaje de carga/error -->
      <div v-if="loading" class="p-4 text-center text-gray-500">
        Cargando registros de alarma...
      </div>
      
      <div v-else-if="error" class="p-4 bg-red-50 text-red-700 rounded-md">
        {{ error }}
      </div>
      
      <!-- Tabla de registros -->
      <div v-else class="overflow-x-auto bg-white rounded-lg border border-gray-200 shadow-sm">
        <table class="min-w-full divide-y divide-gray-200">
          <thead class="bg-gray-50">
            <tr>
              <th class="w-10 px-2 py-3 text-left">
                <input 
                  type="checkbox" 
                  :checked="selectAll && rows.length > 0"
                  @change="toggleSelectAll"
                  class="rounded border-gray-300 text-indigo-600 focus:ring-indigo-500"
                >
              </th>
              <th class="px-4 py-3 text-left text-xs font-medium text-gray-500 uppercase tracking-wider">Fecha/Hora</th>
              <th class="px-4 py-3 text-left text-xs font-medium text-gray-500 uppercase tracking-wider">Tag</th>
              <th class="px-4 py-3 text-left text-xs font-medium text-gray-500 uppercase tracking-wider">Tipo</th>
              <th class="px-4 py-3 text-left text-xs font-medium text-gray-500 uppercase tracking-wider">Estado</th>
              <th class="px-4 py-3 text-left text-xs font-medium text-gray-500 uppercase tracking-wider">Descripción</th>
            </tr>
          </thead>
          <tbody class="bg-white divide-y divide-gray-200">
            <tr v-if="rows.length === 0">
              <td colspan="6" class="px-4 py-4 text-center text-sm text-gray-500">
                No se encontraron registros de alarma
              </td>
            </tr>
            <tr v-for="row in pagedRows" :key="row.ID" class="hover:bg-gray-50">
              <td class="w-10 px-2 py-3">
                <input 
                  type="checkbox" 
                  :checked="selectedRows.has(row.ID)"
                  @change="toggleRowSelection(row.ID)"
                  class="rounded border-gray-300 text-indigo-600 focus:ring-indigo-500"
                >
              </td>
              <td class="px-4 py-3 whitespace-nowrap text-sm font-mono text-gray-900">
                {{ formatDateTime(row.Timestamp) }}
              </td>
              <td class="px-4 py-3 whitespace-nowrap text-sm font-mono text-gray-900">{{ row.Tag }}</td>
              <td class="px-4 py-3 whitespace-nowrap text-sm text-gray-500">{{ row.Tipo || '-' }}</td>
              <td class="px-4 py-3 whitespace-nowrap">
                <span :class="{
                  'px-2 py-1 text-xs font-medium rounded-full': true,
                  'bg-red-100 text-red-800': row.Estatus === 'Activo',
                  'bg-green-100 text-green-800': row.Estatus === 'Inactivo',
                  'bg-gray-100 text-gray-800': !row.Estatus
                }">
                  {{ row.Estatus || 'Desconocido' }}
                </span>
              </td>
              <td class="px-4 py-3 text-sm text-gray-500">{{ row.Descripcion || '-' }}</td>
            </tr>
          </tbody>
        </table>
        
        <!-- Paginación -->
        <div class="px-4 py-2 bg-gray-50 border-t border-gray-200 text-xs text-gray-700 flex items-center justify-between">
          <div>
            Mostrando {{ total === 0 ? 0 : ((page - 1) * pageSize + 1) }}–{{ Math.min(page * pageSize, total) }} de {{ total }} registros
          </div>
          <div class="flex items-center gap-2">
            <label>Por página</label>
            <select class="border border-gray-300 rounded px-2 py-1" v-model.number="pageSize" @change="page = 1">
              <option :value="5">5</option>
              <option :value="10">10</option>
            </select>
            <button class="px-2 py-1 border rounded disabled:opacity-50" @click="page = Math.max(1, page - 1)" :disabled="page <= 1">Anterior</button>
            <span>Página {{ page }} / {{ totalPages }}</span>
            <button class="px-2 py-1 border rounded disabled:opacity-50" @click="page = Math.min(totalPages, page + 1)" :disabled="page >= totalPages">Siguiente</button>
          </div>
        </div>
      </div>
    </div>
  `,
};
const Reports = {
  setup() {
    const q = ref("");
    const status = ref("all");
    const startDate = ref(""); // YYYY-MM-DD
    const endDate = ref("");   // YYYY-MM-DD
    const startTime = ref(""); // HH:MM
    const endTime = ref("");   // HH:MM
    const items = ref([]);
    const loading = ref(false);
    const error = ref("");
    const page = ref(1);
    const pageSize = ref(10);

    const buildDateTime = (d, t, endOfDay=false) => {
      if (!d) return "";
      if (t) return `${d} ${t}:00`;
      return endOfDay ? `${d} 23:59:59` : `${d} 00:00:00`;
    };

    const fetchReports = async () => {
      loading.value = true;
      error.value = "";
      try {
        const params = new URLSearchParams();
        // Construir rango con fecha y hora (preferir 'start'/'end')
        const startDT = buildDateTime(startDate.value, startTime.value, false);
        const endDT = buildDateTime(endDate.value, endTime.value || (startTime.value && !endDate.value ? startTime.value : ''), true);
        if (startDT) params.append('start', startDT);
        if (endDT) params.append('end', endDT);
        const url = `/api/reports?${params.toString()}`;
        const res = await fetch(url);
        if (!res.ok) throw new Error(`HTTP ${res.status}`);
        const data = await res.json();
        items.value = Array.isArray(data) ? data : [];
        page.value = 1;
      } catch (e) {
        error.value = `No se pudieron cargar los reportes: ${e.message}`;
      } finally {
        loading.value = false;
      }
    };

    const filtered = computed(() => {
      const s = q.value.trim().toLowerCase();
      return items.value.filter(r => {
        const text = `${r.id ?? ''} ${r.name ?? ''} ${r.date ?? ''}`.toLowerCase();
        const matchesText = !s || text.includes(s);
        const matchesStatus = status.value === 'all' || r.status === status.value;
        return matchesText && matchesStatus;
      });
    });

    const total = computed(() => filtered.value.length);
    const totalPages = computed(() => Math.max(1, Math.ceil(total.value / pageSize.value)));
    const paged = computed(() => {
      const p = Math.min(Math.max(1, page.value), totalPages.value);
      const startIdx = (p - 1) * pageSize.value;
      return filtered.value.slice(startIdx, startIdx + pageSize.value);
    });

    const reloading = computed(() => loading.value);
    const reload = () => { fetchReports(); };

    const exportExcelReports = () => {
      try {
        const params = new URLSearchParams();
        const startDT = buildDateTime(startDate.value, startTime.value, false);
        const endDT = buildDateTime(endDate.value, endTime.value || (startTime.value && !endDate.value ? startTime.value : ''), true);
        if (startDT) params.append('start', startDT);
        if (endDT) params.append('end', endDT);
        if (status.value && status.value !== 'all') params.append('status', status.value);
        if (q.value && q.value.trim()) params.append('q', q.value.trim());
        const url = `/api/reports/export?${params.toString()}`;
        window.location.href = url;
      } catch (e) {
        console.error('Error iniciando descarga de Excel de reports:', e);
      }
    };

    onMounted(() => { fetchReports(); });

    return { q, status, startDate, endDate, startTime, endTime, filtered, paged, total, page, pageSize, totalPages, reload, reloading, error, exportExcelReports };
  },
  template: `
    <div class="space-y-3">
      <div class="flex items-center justify-between gap-3">
        <h3 class="text-lg font-semibold text-gray-800">Reportes</h3>
        <div class="flex gap-2">
          <button class="px-3 py-2 bg-indigo-600 text-white rounded-lg text-sm font-medium hover:bg-indigo-700 disabled:opacity-60" @click="reload" :disabled="reloading">
            {{ reloading ? 'Actualizando…' : 'Actualizar' }}
          </button>
          <button class="px-3 py-2 bg-green-600 text-white rounded-lg text-sm font-medium hover:bg-green-700" @click="exportExcelReports">
            Descargar Excel
          </button>
        </div>
      </div>
      <p v-if="error" class="text-sm text-red-600">{{ error }}</p>
      <div class="grid grid-cols-1 md:grid-cols-6 gap-3">
        <input class="border border-gray-300 rounded-lg px-3 py-2 text-sm" placeholder="Buscar (id, nombre, fecha)" v-model="q" />
        <select class="border border-gray-300 rounded-lg px-3 py-2 text-sm" v-model="status">
          <option value="all">Todos</option>
          <option value="ok">OK</option>
          <option value="error">Error</option>
        </select>
        <input type="date" class="border border-gray-300 rounded-lg px-3 py-2 text-sm" v-model="startDate" @change="reload" />
        <input type="time" class="border border-gray-300 rounded-lg px-3 py-2 text-sm" v-model="startTime" @change="reload" />
        <input type="date" class="border border-gray-300 rounded-lg px-3 py-2 text-sm" v-model="endDate" @change="reload" />
        <input type="time" class="border border-gray-300 rounded-lg px-3 py-2 text-sm" v-model="endTime" @change="reload" />
      </div>
      <div class="overflow-x-auto">
        <table class="min-w-full text-sm">
          <thead class="text-gray-600">
            <tr>
              <th class="text-left py-2 pr-3">ID</th>
              <th class="text-left py-2 pr-3">Nombre</th>
              <th class="text-left py-2 pr-3">Fecha</th>
              <th class="text-left py-2 pr-3">Estado</th>
              <th class="text-right py-2">Valor</th>
            </tr>
          </thead>
          <tbody>
            <tr v-if="reloading">
              <td colspan="5" class="py-3 text-gray-500">Cargando…</td>
            </tr>
            <tr v-else v-for="r in paged" :key="r.id" class="border-t">
              <td class="py-2 pr-3">{{ r.id ?? '-' }}</td>
              <td class="py-2 pr-3">{{ r.name ?? '-' }}</td>
              <td class="py-2 pr-3">{{ r.date ?? '-' }}</td>
              <td class="py-2 pr-3">
                <span class="inline-flex items-center gap-2 px-2 py-1 rounded-full text-xs font-semibold" :class="r.status === 'ok' ? 'bg-green-100 text-green-700' : 'bg-red-100 text-red-700'">
                  <span class="w-2 h-2 rounded-full" :class="r.status === 'ok' ? 'bg-green-600' : 'bg-red-600'"></span>
                  {{ r.status === 'ok' ? 'OK' : 'Error' }}
                </span>
              </td>
              <td class="py-2 text-right">{{ (r.value ?? 0).toFixed ? r.value.toFixed(3) : '-' }}</td>
            </tr>
            <tr v-if="filtered.length === 0">
              <td colspan="5" class="py-3 text-gray-500">Sin resultados</td>
            </tr>
          </tbody>
        </table>
      </div>
      <div class="flex items-center justify-between gap-3 text-sm text-gray-700">
        <div>
          Mostrando {{ filtered.length === 0 ? 0 : ((page - 1) * pageSize + 1) }}–{{ Math.min(page * pageSize, filtered.length) }} de {{ filtered.length }}
        </div>
        <div class="flex items-center gap-2">
          <label>Por página</label>
          <select class="border border-gray-300 rounded px-2 py-1" v-model.number="pageSize" @change="page = 1">
            <option :value="5">5</option>
            <option :value="10">10</option>
          </select>
          <button class="px-2 py-1 border rounded disabled:opacity-50" @click="page = Math.max(1, page - 1)" :disabled="page <= 1">Anterior</button>
          <span>Página {{ page }} / {{ totalPages }}</span>
          <button class="px-2 py-1 border rounded disabled:opacity-50" @click="page = Math.min(totalPages, page + 1)" :disabled="page >= totalPages">Siguiente</button>
        </div>
      </div>
    </div>
  `,
};

// Nueva vista: formulario para insertar/actualizar un dato en la DB
const UpdateValue = {
  setup() {
    const nombre = ref("");
    const valor = ref("");
    const sending = ref(false);
    const message = ref("");
    const error = ref("");

    const submit = async () => {
      message.value = "";
      error.value = "";
      sending.value = true;
      try {
        const res = await fetch('/api/update', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ nombre: nombre.value, valor: valor.value })
        });
        const data = await res.json().catch(() => ({}));
        if (!res.ok || data.success === false) {
          throw new Error(data.message || `HTTP ${res.status}`);
        }
        message.value = 'Actualizado correctamente';
        nombre.value = '';
        valor.value = '';
      } catch (e) {
        error.value = `Error: ${e.message}`;
      } finally {
        sending.value = false;
      }
    };

    return { nombre, valor, sending, message, error, submit };
  },
  template: `
    <div class="space-y-4">
      <h3 class="text-lg font-semibold text-gray-800">Actualizar/Insertar dato</h3>
      <p class="text-sm text-gray-500">Inserta un registro en la tabla <code>registros</code> con <code>nombre</code> y <code>valor</code>.</p>
      <div class="grid grid-cols-1 md:grid-cols-3 gap-3">
        <input class="border border-gray-300 rounded-lg px-3 py-2 text-sm" placeholder="Nombre (ej. Presión diferencial)" v-model="nombre" />
        <input class="border border-gray-300 rounded-lg px-3 py-2 text-sm" placeholder="Valor numérico" v-model="valor" type="number" step="any" />
        <button class="px-3 py-2 bg-indigo-600 text-white rounded-lg text-sm font-medium hover:bg-indigo-700 disabled:opacity-60" :disabled="sending || !nombre" @click="submit">
          {{ sending ? 'Enviando…' : 'Guardar' }}
        </button>
      </div>
      <p v-if="message" class="text-sm text-green-700">{{ message }}</p>
      <p v-if="error" class="text-sm text-red-600">{{ error }}</p>
    </div>
  `,
};

// Vista PID
const PIDView = {
  data(){
    return {
      loading: false,
      error: '',
      okmsg: '',
      form: {
        id: 'default',
        pv_tag: 'Presion_Casing', // PV fijo
        ao_tag: 'AO-01',
        set_point: 0,
        kp: 1,
        ki: 0,
        kd: 0,
        sample_time: 1
      },
      metrics: { output: null, p: null, i: null, d: null, error: null, pv: null, timestamp: null },
      _tm: null,
    };
  },
  methods: {
    persist(){
      try {
        localStorage.setItem('pid_form_default', JSON.stringify(this.form));
      } catch (_) {}
    },
    loadPersisted(){
      try {
        const raw = localStorage.getItem('pid_form_default');
        if (raw) {
          const obj = JSON.parse(raw);
          if (obj && typeof obj === 'object') {
            this.form = {
              id: obj.id ?? this.form.id,
              pv_tag: obj.pv_tag ?? this.form.pv_tag,
              ao_tag: obj.ao_tag ?? this.form.ao_tag,
              set_point: typeof obj.set_point === 'number' ? obj.set_point : parseFloat(obj.set_point) || this.form.set_point,
              kp: typeof obj.kp === 'number' ? obj.kp : parseFloat(obj.kp) || this.form.kp,
              ki: typeof obj.ki === 'number' ? obj.ki : parseFloat(obj.ki) || this.form.ki,
              kd: typeof obj.kd === 'number' ? obj.kd : parseFloat(obj.kd) || this.form.kd,
              sample_time: typeof obj.sample_time === 'number' ? obj.sample_time : parseFloat(obj.sample_time) || this.form.sample_time,
            };
          }
        }
      } catch (_) {}
    },
    reflectAO(val){
      try{
        const mode = String(window.modoControl||'').toUpperCase();
        if (mode === 'MANUAL') return; // no sobreescribir la vista en modo manual
        const el = document.getElementById('ao01Value');
        const num = Number(val);
        if (el && Number.isFinite(num)){
          const pct = Math.max(0, Math.min(100, num));
          el.textContent = pct.toFixed(1) + ' %';
        }
      }catch(_){ }
    },
    async initPid(){
      try{
        this.loading = true; this.error=''; this.okmsg='';
        const r = await fetch('/api/pid/init', {
          method:'POST', headers:{'Content-Type':'application/json'}, body: JSON.stringify(this.form)
        });
        const j = await r.json();
        if(!j.success) throw new Error(j.message || 'No se pudo inicializar');
        this.okmsg = 'PID inicializado';
      }catch(e){ this.error = e.message; }
      finally{ this.loading=false; }
    },
    async updatePid(){
      try{
        this.loading = true; this.error=''; this.okmsg='';
        const r = await fetch('/api/pid/update', {
          method:'POST', headers:{'Content-Type':'application/json'}, body: JSON.stringify(this.form)
        });
        const j = await r.json();
        if(!j.success) throw new Error(j.message || 'No se pudo actualizar');
        this.okmsg = 'Parámetros actualizados';
      }catch(e){ this.error = e.message; }
    },
    async step(){
      try{
        const u = new URLSearchParams({ id: this.form.id });
        const r = await fetch(`/api/pid/step?${u.toString()}`);
        const j = await r.json();
        if(!j.success) throw new Error(j.message || 'PID step error');
        this.metrics = {
          output: j.output,
          p: j.p,
          i: j.i,
          d: j.d,
          error: j.error,
          pv: j.pv,
          timestamp: j.timestamp
        };
        this.reflectAO(this.metrics.output);
      }catch(e){ this.error = e.message; }
    }
  },
  watch: {
    form: {
      handler(){ this.persist(); },
      deep: true
    }
  },
  mounted(){
    this.loadPersisted();
    this._tm = setInterval(() => this.step(), 1000);
  },
  beforeUnmount(){ if(this._tm) clearInterval(this._tm); },
  template: `
    <div class="space-y-4">
      <div class="flex items-center justify-between">
        <h2 class="text-lg font-semibold text-gray-800">Control PID</h2>
        <div class="flex gap-2">
          <button @click="initPid" class="px-3 py-2 bg-indigo-600 text-white rounded-md text-sm hover:bg-indigo-700" :disabled="loading">Inicializar</button>
          <button @click="updatePid" class="px-3 py-2 bg-gray-700 text-white rounded-md text-sm hover:bg-gray-800" :disabled="loading">Actualizar</button>
        </div>
      </div>

      <div class="grid grid-cols-1 md:grid-cols-3 gap-3">
        <div>
          <label class="block text-sm font-medium text-gray-700 mb-1">PV Tag</label>
          <input class="w-full px-3 py-2 border rounded-md text-sm bg-gray-50" :value="form.pv_tag" disabled />
        </div>
        <div>
          <label class="block text-sm font-medium text-gray-700 mb-1">AO Tag (salida)</label>
          <input v-model="form.ao_tag" class="w-full px-3 py-2 border rounded-md text-sm" placeholder="AO-01" />
        </div>
        <div>
          <label class="block text-sm font-medium text-gray-700 mb-1">Tiempo (s)</label>
          <input type="number" step="any" v-model.number="form.sample_time" class="w-full px-3 py-2 border rounded-md text-sm" />
        </div>
        <div>
          <label class="block text-sm font-medium text-gray-700 mb-1">Set Point</label>
          <input type="number" step="any" v-model.number="form.set_point" class="w-full px-3 py-2 border rounded-md text-sm" />
        </div>
        <div>
          <label class="block text-sm font-medium text-gray-700 mb-1">Kp</label>
          <input type="number" step="any" v-model.number="form.kp" class="w-full px-3 py-2 border rounded-md text-sm" />
        </div>
        <div>
          <label class="block text-sm font-medium text-gray-700 mb-1">Ki</label>
          <input type="number" step="any" v-model.number="form.ki" class="w-full px-3 py-2 border rounded-md text-sm" />
        </div>
        <div>
          <label class="block text-sm font-medium text-gray-700 mb-1">Kd</label>
          <input type="number" step="any" v-model.number="form.kd" class="w-full px-3 py-2 border rounded-md text-sm" />
        </div>
      </div>

      <div v-if="error" class="p-3 bg-red-50 text-red-700 rounded">{{ error }}</div>
      <div v-if="okmsg" class="p-3 bg-green-50 text-green-700 rounded">{{ okmsg }}</div>

      <div class="grid grid-cols-1 md:grid-cols-5 gap-3">
        <div class="p-3 bg-white border rounded">
          <div class="text-xs text-gray-500">Señal de Control (Potencia)</div>
          <div class="text-xl font-mono">{{ metrics.output?.toFixed ? metrics.output.toFixed(2) : metrics.output ?? '-' }} %</div>
        </div>
        <div class="p-3 bg-white border rounded">
          <div class="text-xs text-gray-500">Término Proporcional (P)</div>
          <div class="text-xl font-mono">{{ metrics.p?.toFixed ? metrics.p.toFixed(3) : metrics.p ?? '-' }}</div>
        </div>
        <div class="p-3 bg-white border rounded">
          <div class="text-xs text-gray-500">Término Integral (I)</div>
          <div class="text-xl font-mono">{{ metrics.i?.toFixed ? metrics.i.toFixed(3) : metrics.i ?? '-' }}</div>
        </div>
        <div class="p-3 bg-white border rounded">
          <div class="text-xs text-gray-500">Término Derivativo (D)</div>
          <div class="text-xl font-mono">{{ metrics.d?.toFixed ? metrics.d.toFixed(3) : metrics.d ?? '-' }}</div>
        </div>
        <div class="p-3 bg-white border rounded">
          <div class="text-xs text-gray-500">Error Actual</div>
          <div class="text-xl font-mono">{{ metrics.error?.toFixed ? metrics.error.toFixed(3) : metrics.error ?? '-' }}</div>
        </div>
      </div>

      <div class="text-xs text-gray-500">PV: {{ metrics.pv ?? '-' }} | Actualizado: {{ metrics.timestamp ?? '-' }}</div>
    </div>
  `,
};

const routes = [
  { path: '/', component: Home },
  { path: '/trend', component: TrendView },
  { path: '/reports', component: Reports },
  { path: '/update', component: UpdateValue },
  { path: '/pid', component: PIDView },
  { path: '/alarm-config', component: AlarmConfig },
  { path: '/alarm-log', component: AlarmLog },
  { path: '/login', component: Login },
  { path: '/logout', component: Logout },
];
const router = createRouter({ history: createWebHashHistory(), routes });

// Mover el contenedor SPA dentro del <main> para que reemplace al dashboard
const host = document.getElementById('spa-app');
const mainEl = document.getElementById('dashboard-content');
if (host && mainEl && host.parentElement !== mainEl) {
  mainEl.prepend(host);
}

// Alternar visibilidad entre Dashboard (main) y SPA según la ruta
function updateVisibility(path) {
  const showSpa = path !== '/';
  if (host) host.style.display = showSpa ? '' : 'none';
  if (mainEl) {
    // Oculta solo el contenido del dashboard, no el propio host que está dentro
    for (const child of Array.from(mainEl.children)) {
      if (child !== host) child.style.display = showSpa ? 'none' : '';
    }
  }
  // Si volvemos al Home, forzar resize de los charts principales
  if (!showSpa && window.resizeAllCharts) {
    setTimeout(window.resizeAllCharts, 10);
  }
  window.scrollTo(0, 0);
}

router.afterEach((to) => { updateVisibility(to.path); console.debug('route', to.path); });

router.beforeEach((to) => {
  return true;
});

const spa = createApp({});
spa.use(router);
router.isReady().then(() => updateVisibility(router.currentRoute.value.path));
spa.mount('#spa-app');

const bindSidebarLinks = () => {
  // Captura cualquier enlace con hash que pertenezca al SPA y usa Vue Router
  document.querySelectorAll('a[href^="#/"]').forEach(a => {
    a.addEventListener('click', (e) => {
      try {
        const href = a.getAttribute('href') || '';
        if (!href.startsWith('#/')) return;
        e.preventDefault();
        const path = href.slice(1); // '#/alarm-log' => '/alarm-log'
        router.push(path).then(() => updateVisibility(path)).catch(() => {});
      } catch (_) { /* noop */ }
    });
  });
};

bindSidebarLinks();
// Asegura que al cambiar el hash manualmente también se refleje la visibilidad
window.addEventListener('hashchange', () => updateVisibility(router.currentRoute.value.path));
