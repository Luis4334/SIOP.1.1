// Lógica para mostrar y ocultar el pop-up
// Este código se ejecuta cuando el DOM (estructura HTML) esté completamente cargado.

document.addEventListener("DOMContentLoaded", () => {
  // Referencias a los elementos del DOM
  const openBtn = document.getElementById("openPopupBtn");
  const closeBtn = document.getElementById("closePopupBtn");
  const popup = document.getElementById("popupContainer");

  // Comprobamos que todos los elementos necesarios existan
  if (!openBtn || !closeBtn || !popup) {
    // Esto aparecerá en la consola si falta algún ID.
    console.error(
      "Uno o más elementos del pop-up (botones o contenedor) no se encontraron al cargar el script. Verifique los IDs."
    );
    return;
  }

  /**
   * Muestra el pop-up (eliminando la clase que lo oculta).
   */
  function openPopup() {
    popup.classList.remove("hidden-popup");
  }

  /**
   * Cierra el pop-up (añadiendo la clase que lo oculta).
   */
  function closePopup() {
    popup.classList.add("hidden-popup");
  }

  // 1. Inicializamos el evento para abrir
  openBtn.addEventListener("click", openPopup);

  // 2. Inicializamos el evento para cerrar (desde el botón dentro del pop-up)
  closeBtn.addEventListener("click", closePopup);

  // 3. Ocultar el pop-up si se hace clic en el fondo oscuro (overlay)
  popup.addEventListener("click", (e) => {
    // Si el clic ocurrió directamente en el contenedor del pop-up (e.target === popup), lo cerramos.
    if (e.target === popup) {
      closePopup();
    }
  });
});
