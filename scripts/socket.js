// --- Configuración de la Conexión Socket.IO ---
// Nota: En un entorno real, la URL del socket debe ser configurada.
// Aquí asumimos que corre en el mismo host.
const socket = io();
const MAX_DATA_POINTS = 200; // Límite de puntos para el historial visible

// --- amCharts: Inicialización ---
// Se inicializa dentro de un bloque am5.ready para asegurar que esté cargado
am5.ready(function () {
  const root = am5.Root.new("realTimeChartDiv");
  root.setThemes([am5themes_Animated.new(root)]);

  // Configuración de Root para mejorar la estética general
  root.interfaceColors.set("background", am5.color(0xf4f4f5)); // bg-gray-100
  root.interfaceColors.set("grid", am5.color(0xe5e7eb)); // border-gray-200

  const chart = root.container.children.push(
    am5xy.XYChart.new(root, {
      panX: true,
      panY: false, // Solo zoom y pan en X
      wheelX: "panX",
      wheelY: "zoomX",
      pinchZoomX: true,
      layout: root.verticalLayout, // Usamos verticalLayout para el gráfico y la leyenda
      paddingLeft: 10,
      paddingRight: 10,
      paddingTop: 10,
      paddingBottom: 10,
    })
  );

  // Crear renderizador para Ejes
  const rendererX = am5xy.AxisRendererX.new(root, {
    minGridDistance: 30,
  });
  rendererX.labels.template.setAll({
    rotation: -45,
    centerY: am5.p50,
    centerX: am5.p100,
  });

  const xAxis = chart.xAxes.push(
    am5xy.CategoryAxis.new(root, {
      categoryField: "tiempo",
      renderer: rendererX,
      tooltip: am5.Tooltip.new(root, {}),
    })
  );

  const yAxis = chart.yAxes.push(
    am5xy.ValueAxis.new(root, {
      renderer: am5xy.AxisRendererY.new(root, {}),
      strictMinMax: true, // Asegura que los límites sean estrictos
    })
  );

  let chartData = [];
  let seriesMap = {}; // Mapa para mantener referencia a las series creadas

  // Crear el Zoom de la Gráfica
  chart.set(
    "cursor",
    am5xy.XYCursor.new(root, {
      behavior: "zoomX",
    })
  );

  // Crear la Leyenda
  const legend = chart.children.push(
    am5.Legend.new(root, {
      centerX: am5.percent(50),
      x: am5.percent(50),
    })
  );

  // Funciones de Resaltado (Highlighting)
  function handleHover(series) {
    if (series) {
      // Atenuar todas las series
      chart.series.each(function (chartSeries) {
        if (series != chartSeries) {
          chartSeries.set("strokeOpacity", 0.2);
          chartSeries.strokes.template.set("strokeWidth", 1);
        } else {
          // Resaltar la serie actual
          chartSeries.set("strokeOpacity", 1);
          chartSeries.strokes.template.set("strokeWidth", 3);
        }
      });
    }
  }

  function handleOut() {
    // Restaurar la opacidad y ancho de todas las series al dejar de hacer hover
    chart.series.each(function (chartSeries) {
      chartSeries.set("strokeOpacity", 1);
      chartSeries.strokes.template.set("strokeWidth", 2); // Ancho predeterminado
    });
  }

  // Función para crear o actualizar Series (Líneas)
  function getOrCreateSeries(name) {
    if (seriesMap[name]) {
      return seriesMap[name];
    }

    const series = chart.series.push(
      am5xy.LineSeries.new(root, {
        name: name,
        xAxis: xAxis,
        yAxis: yAxis,
        valueYField: name,
        categoryXField: "tiempo",
        tooltip: am5.Tooltip.new(root, {
          labelText: "{name}: {valueY}",
        }),
        strokeWidth: 2, // Ancho predeterminado
      })
    );

    // Añadir un punto visual en cada dato (Bullet)
    series.bullets.push(function () {
      return am5.Bullet.new(root, {
        sprite: am5.Circle.new(root, {
          radius: 4,
          fill: series.get("fill"),
        }),
      });
    });

    seriesMap[name] = series;
    return series;
  }

  // Función de Actualización de Datos y Resaltado
  window.updateChart = (data) => {
    const parsedData = JSON.parse(data);

    if (!parsedData || parsedData.length === 0) return;

    // Obtener los nombres de las variables para el formulario
    const variableNames = [...new Set(parsedData.map((item) => item.nombre))];
    populateVariableSelect(variableNames);

    // 1. Crear el nuevo objeto de datos (punto en el tiempo)
    const newPoint = {
      tiempo: parsedData[0].tiempo,
    };

    // 2. Rellenar el nuevo punto con todos los valores de las variables
    parsedData.forEach((item) => {
      newPoint[item.nombre] = item.valor;
      getOrCreateSeries(item.nombre);
    });

    // 3. Añadir el nuevo punto de datos al arreglo principal
    chartData.push(newPoint);

    // 4. Mantener el límite de puntos de datos (MAX_DATA_POINTS)
    if (chartData.length > MAX_DATA_POINTS) {
      chartData.shift();
    }

    // 5. Asignar los datos al Eje X (Categorías)
    xAxis.data.setAll(chartData);

    // 6. Asignar los datos a cada Serie
    Object.keys(seriesMap).forEach((name) => {
      seriesMap[name].data.setAll(chartData);
    });

    // 7. Enfocar el eje X para mantener el último punto visible
    if (chartData.length > 1) {
      xAxis.zoomToIndexes(
        Math.max(0, chartData.length - MAX_DATA_POINTS),
        chartData.length
      );
    }

    // 8. Actualizar Leyenda y añadir Eventos de Hover
    legend.data.setAll(chart.series.values);
    legend.itemContainers.each(function (container) {
      const series = container.dataItem.dataContext;
      // Prevenir duplicación de eventos
      container.events.off("pointerover");
      container.events.off("pointerout");

      container.events.on("pointerover", function () {
        handleHover(series);
      });
      container.events.on("pointerout", function () {
        handleOut();
      });
    });
  };
}); // Fin am5.ready

// --- Lógica de Alarmas y Configuración ---

// Elementos de la Interfaz
const alarmForm = document.getElementById("alarm-form");
const variableSelect = document.getElementById("variable-select");
const minLimitInput = document.getElementById("min-limit");
const maxLimitInput = document.getElementById("max-limit");
const alarmDisplay = document.getElementById("alarm-display");
const configMessage = document.getElementById("config-message");

// 1. Llenar el Selector de Variables
const populateVariableSelect = (variableNames) => {
  // Solo llena las opciones si están vacías o si las variables han cambiado
  if (
    variableSelect.options.length <= 1 ||
    variableNames.length !== variableSelect.options.length - 1
  ) {
    variableSelect.innerHTML = "";

    // Opción por defecto (puede ser útil si no hay variables)
    const defaultOption = document.createElement("option");
    defaultOption.value = "";
    defaultOption.textContent = "Seleccione una variable";
    defaultOption.disabled = true;
    defaultOption.selected = true;
    variableSelect.appendChild(defaultOption);

    variableNames.forEach((name) => {
      const option = document.createElement("option");
      option.value = name;
      option.textContent = name;
      variableSelect.appendChild(option);
    });
    // Si hay variables, selecciona la primera para mayor usabilidad
    if (variableNames.length > 0) {
      variableSelect.selectedIndex = 1;
    }
  }
};

// 2. Manejar el Envío del Formulario
alarmForm.addEventListener("submit", (e) => {
  e.preventDefault();

  if (!variableSelect.value) {
    configMessage.textContent = "Por favor, seleccione una variable.";
    configMessage.className = "mt-3 text-sm font-medium text-red-600";
    return;
  }

  const dataToSend = {
    name: variableSelect.value,
    min: parseFloat(minLimitInput.value),
    max: parseFloat(maxLimitInput.value),
  };

  // Validación simple
  if (dataToSend.min >= dataToSend.max) {
    configMessage.textContent =
      "El límite mínimo debe ser menor que el límite máximo.";
    configMessage.className = "mt-3 text-sm font-medium text-red-600";
    return;
  }

  // Enviar los datos al backend a través de SocketIO
  socket.emit("set_alarm_limit", dataToSend);
  configMessage.textContent = "Enviando límites...";
  configMessage.className = "mt-3 text-sm font-medium text-gray-500";
});

// 3. Recepción del Estado de Configuración
socket.on("alarm_config_status", (status) => {
  configMessage.textContent = status.message;
  if (status.success) {
    configMessage.className = "mt-3 text-sm font-medium text-green-600";
  } else {
    configMessage.className = "mt-3 text-sm font-medium text-red-600";
  }
  // Limpiar mensaje después de unos segundos
  setTimeout(() => {
    configMessage.textContent = "";
  }, 5000);
});

// 4. Manejar Notificaciones de Alarma
socket.on("alarm_notification", (data) => {
  const alarmStatus = JSON.parse(data);

  // Si no hay alarmas, muestra un mensaje por defecto
  if (!alarmStatus || alarmStatus.length === 0) {
    alarmDisplay.innerHTML =
      '<p class="text-gray-500">No hay alarmas configuradas o activas.</p>';
    return;
  }

  alarmDisplay.innerHTML = ""; // Limpia el panel

  // Ordenar las alarmas, poniendo primero las que no están en "OK"
  alarmStatus.sort((a, b) =>
    a.status === "OK" ? 1 : b.status === "OK" ? -1 : 0
  );

  alarmStatus.forEach((item) => {
    const isAlarm = item.status !== "OK";

    // Determinar estilo (Tailwind CSS)
    let bgColor, textColor, statusText, icon;
    if (isAlarm) {
      bgColor = "bg-red-100 border-red-500 animate-pulse";
      textColor = "text-red-700";
      icon = "🔴";
    } else {
      bgColor = "bg-green-100 border-green-500";
      textColor = "text-green-700";
      icon = "🟢";
    }

    statusText = `${icon} ${item.status}`;

    const card = document.createElement("div");
    card.className = `p-3 border-l-4 ${bgColor} ${textColor} rounded-lg shadow-md transition-all`;
    card.innerHTML = `
                    <p class="font-bold text-lg">${item.name}</p>
                    <p class="text-sm">Valor Actual: <span class="font-semibold">${item.value.toFixed(
                      3
                    )}</span></p>
                    <p class="text-sm mt-1 font-medium">${statusText}</p>
                `;
    alarmDisplay.appendChild(card);
  });
});

// --- Manejo de Eventos Socket.IO para Conexión ---
socket.on("connect", () => {
  document.getElementById("conn-status").textContent = "Conectado";
  document.getElementById("conn-status").className = "text-green-600 font-bold";
  console.log("Conectado al servidor SocketIO");
});

socket.on("disconnect", () => {
  document.getElementById("conn-status").textContent = "Desconectado";
  document.getElementById("conn-status").className = "text-red-600 font-bold";
  console.error("Desconectado del servidor SocketIO");
  // Limpiar el gráfico y datos
  window.chartData = [];
  if (typeof window.updateChart === "function") {
    window.updateChart(JSON.stringify([]));
  }
});

// Evento clave: recibe los datos emitidos desde Flask
socket.on("update_data", (data) => {
  if (typeof window.updateChart === "function") {
    window.updateChart(data);
  }
});

// Sidebar collapse functionality del menu navbar
const sidebar = document.getElementById("sidebar");
const collapseBtn = document.getElementById("collapse-btn");
const sidebarTexts = document.querySelectorAll(".sidebar-text");
const dropdownArrows = document.querySelectorAll(".dropdown-arrow");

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
});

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
