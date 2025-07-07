function obtenerEventosDelCalendario() {
  const hojaConfiguracion = SpreadsheetApp.getActiveSpreadsheet().getSheetByName("Configuracion");
  const hoja = SpreadsheetApp.getActiveSpreadsheet().getSheetByName("EventosDiarios");
  const calendario = CalendarApp.getDefaultCalendar();

  const valorCelda = hojaConfiguracion.getRange("B2").getValue();
  if (!(valorCelda instanceof Date)) {
    Logger.log("La celda B2 no contiene una fecha válida. Por favor, asegúrese de que la celda B2 contenga una fecha en formato YYYY-MM-DD.");
    return;
  }

  const inicioJornada = new Date(valorCelda);
  inicioJornada.setHours(8, 30, 0, 0); // Hora de inicio del día de trabajo
  const finJornada = new Date(inicioJornada);
  finJornada.setHours(18, 30, 0, 0); // Hora de fin del día de trabajo

  const comidaInicio = new Date(inicioJornada);
  comidaInicio.setHours(14, 0, 0, 0); // Inicio del horario de comida
  const comidaFin = new Date(inicioJornada);
  comidaFin.setHours(15, 0, 0, 0); // Fin del horario de comida

  // Limpiar el contenido existente en la hoja "EventosDiarios"
  hoja.getRange(2, 1, hoja.getLastRow(), hoja.getLastColumn()).clearContent();

  // Obtener todos los eventos del día hasta el final del día
  const eventos = calendario.getEvents(inicioJornada, new Date(valorCelda.setHours(23, 59, 59, 999)));

  // Log para depuración: ver qué eventos se obtienen del calendario
  Logger.log("--- Eventos obtenidos del calendario para %s ---", Utilities.formatDate(valorCelda, Session.getScriptTimeZone(), "yyyy-MM-dd"));
  eventos.forEach(e => Logger.log("  - %s (%s - %s)", e.getTitle(), Utilities.formatDate(e.getStartTime(), Session.getScriptTimeZone(), "HH:mm"), Utilities.formatDate(e.getEndTime(), Session.getScriptTimeZone(), "HH:mm")));
  Logger.log("-----------------------------------------------");

  var index_new = 0; // Índice para la fila en la hoja de cálculo

  // `ultimaHoraProcesada` debe comenzar en el inicio de la jornada laboral
  let ultimaHoraProcesada = inicioJornada;

  for (let i = 1; i < eventos.length; i++) { // Mantener i = 1 según lo solicitado
    const eventoActual = eventos[i];

    const eventoStartTime = eventoActual.getStartTime();
    const eventoEndTime = eventoActual.getEndTime();

    // Determinar si el evento debe ser IGNORADO para la ESCRITURA y traslapes
    // Pero su tiempo debe seguir avanzando ultimaHoraProcesada
    const esEventoNoRelevanteParaEscritura = 
        eventoActual.getTitle() === "Fuera de la oficina" ||
        eventoStartTime.getTime() === eventoEndTime.getTime() || // Eventos de 0 duración
        eventoEndTime.getTime() <= inicioJornada.getTime(); // Termina antes o justo al inicio de la jornada

    // --- Procesamiento de huecos antes del evento/secuencia actual ---
    // Este cálculo de hueco debe suceder SIEMPRE, incluso si el eventoActual no se va a escribir.
    // El hueco debe comenzar no antes de inicioJornada.
    let inicioHueco = new Date(Math.max(ultimaHoraProcesada.getTime(), inicioJornada.getTime()));
    let finHueco = eventoStartTime; // El hueco termina en el inicio del evento actual

    // Ajuste clave: Si el inicio del hueco excede finJornada y el fin del hueco también, no generar este hueco.
    // Pero si el fin del hueco está antes de finJornada o el inicio del hueco está antes de finJornada, procesarlo.
    if (inicioHueco.getTime() < finJornada.getTime() && finHueco.getTime() > inicioHueco.getTime()) {
      // Limitar el fin del hueco a finJornada si este lo excede
      let finHuecoLimitado = new Date(Math.min(finHueco.getTime(), finJornada.getTime()));

      // Solo crear hueco si el inicio del hueco es anterior al fin limitado y hay duración
      if (finHuecoLimitado.getTime() > inicioHueco.getTime()) {
          let diferencias = compararHoras(inicioHueco, finHuecoLimitado);
          if (diferencias && diferencias[1] > 0) { // Asegurarse de que hay minutos de diferencia
              // Solo agregar tarea si el hueco no se superpone con el periodo de comida
              if (!estaEnPeriodoComida(inicioHueco, finHuecoLimitado, comidaInicio, comidaFin)) {
                  let objNewRow = {
                    diferencias,
                    index_new,
                    valorCelda,
                    horaFin: inicioHueco, // El inicio del hueco
                    horaInicioNext: finHuecoLimitado // El fin del hueco
                  };
                  if (agregarNuevaTarea(hoja, objNewRow)) index_new++;
              }
          }
      }
    }
    
    // Si el evento actual no es relevante para la escritura (por ejemplo, "Fuera de la oficina"),
    // simplemente avanzamos `ultimaHoraProcesada` y continuamos al siguiente evento.
    if (esEventoNoRelevanteParaEscritura) {
      ultimaHoraProcesada = new Date(Math.max(ultimaHoraProcesada.getTime(), eventoEndTime.getTime()));
      continue; // Saltar al siguiente evento en el bucle for, sin escribir este.
    }


    // A partir de aquí, el evento "eventoActual" es un candidato para ser escrito.
    // Procedemos con la lógica de traslapes y huecos.

    let horaInicioBloque = eventoStartTime;
    let horaFinBloque = eventoEndTime;
    let tituloBloque = eventoActual.getTitle();
    let descripcionBloque = limpiarHTML(eventoActual.getDescription());
    let ubicacionBloque = eventoActual.getLocation();

    let esSecuenciaTraslapada = false;
    let eventosEnSecuencia = [eventoActual]; // Iniciar con el evento actual para la secuencia

    // Detección y agrupamiento de secuencias traslapadas
    if (i + 1 < eventos.length &&
        seTraslapan(eventoActual, eventos[i + 1]) &&
        !esEventoNoRelevanteParaEscrituraEventoInterno(eventos[i + 1], inicioJornada) // Verificar relevancia del siguiente
        ) {
      
      esSecuenciaTraslapada = true;
      let k = i + 1; // Usamos 'k' para iterar los siguientes eventos en la secuencia
      while (k < eventos.length &&
             seTraslapan(eventosEnSecuencia[eventosEnSecuencia.length - 1], eventos[k]) &&
             !esEventoNoRelevanteParaEscrituraEventoInterno(eventos[k], inicioJornada)) {
        
        eventosEnSecuencia.push(eventos[k]);
        // La hora de fin del bloque de traslape es la hora de fin más tardía de los eventos en la secuencia
        if (eventos[k].getEndTime().getTime() > horaFinBloque.getTime()) {
          horaFinBloque = eventos[k].getEndTime();
        }
        k++; // Avanzar el índice local para el while
      }
      // Una vez que el while termina, avanzamos 'i' al final de la secuencia agrupada
      i = k - 1; // 'i' se posiciona en el último evento procesado en esta secuencia

      // Si fue una secuencia traslapada, actualizar los datos del bloque con los combinados
      horaInicioBloque = eventosEnSecuencia[0].getStartTime(); // El inicio de la secuencia es el inicio del primer evento en ella
      tituloBloque = eventosEnSecuencia.map(e => e.getTitle()).join(", ");
      descripcionBloque = eventosEnSecuencia.map(e => limpiarHTML(e.getDescription())).filter(Boolean).join(", ");
      ubicacionBloque = ""; // Vacío para traslapes combinados
    }

    // --- Escribir el evento individual o el bloque de traslapes ---
    // Asegurarse de que el evento/bloque que se va a escribir empiece en o después de inicioJornada
    const horaInicioRealParaEscritura = new Date(Math.max(horaInicioBloque.getTime(), inicioJornada.getTime()));
    const horaFinRealParaEscritura = horaFinBloque; // La hora de fin del evento es su hora de fin real

    hoja.getRange(index_new + 2, 1).setValue(getRandomInt(10).toString());
    hoja.getRange(index_new + 2, 2).setValue(Utilities.formatDate(valorCelda, Session.getScriptTimeZone(), "yyyy-MM-dd"));
    hoja.getRange(index_new + 2, 3).setValue(Utilities.formatDate(horaInicioRealParaEscritura, Session.getScriptTimeZone(), "HH:mm"));
    hoja.getRange(index_new + 2, 4).setValue(Utilities.formatDate(horaFinRealParaEscritura, Session.getScriptTimeZone(), "HH:mm"));
    hoja.getRange(index_new + 2, 5).setValue(tituloBloque);
    hoja.getRange(index_new + 2, 6).setValue(descripcionBloque);
    hoja.getRange(index_new + 2, 7).setValue(ubicacionBloque);
    index_new++;

    // Actualizar la ultimaHoraProcesada con el final del bloque que acabamos de escribir.
    // Esto es CRUCIAL para el cálculo de los siguientes huecos.
    // La ultimaHoraProcesada siempre será el máximo entre su valor actual y el fin del evento que se acaba de escribir.
    ultimaHoraProcesada = new Date(Math.max(ultimaHoraProcesada.getTime(), horaFinRealParaEscritura.getTime()));
  }

  // --- Manejo del hueco final del día ---
  // Después de procesar todos los eventos, verifica si hay un hueco desde la última hora procesada hasta el fin de la jornada.
  // Este hueco SOLO debe crearse si ultimaHoraProcesada es anterior a finJornada.
  if (ultimaHoraProcesada.getTime() < finJornada.getTime()) {
    let diferencias = compararHoras(ultimaHoraProcesada, finJornada);
    if (diferencias && diferencias[1] > 0) { // Asegurarse de que hay minutos de diferencia
      if (!estaEnPeriodoComida(ultimaHoraProcesada, finJornada, comidaInicio, comidaFin)) {
          let objNewRow = {
              diferencias,
              index_new,
              valorCelda,
              horaFin: ultimaHoraProcesada,
              horaInicioNext: finJornada
          };
          if (agregarNuevaTarea(hoja, objNewRow)) index_new++;
      }
    }
  }

  // Llamar a la función para sumar las horas por ID
  sumarHorasPorId();
}

// Nueva función auxiliar para verificar si un evento es "no relevante" para la escritura
function esEventoNoRelevanteParaEscrituraEventoInterno(evento, inicioJornada) {
    const eventoStartTime = evento.getStartTime();
    const eventoEndTime = evento.getEndTime();
    return evento.getTitle() === "Fuera de la oficina" ||
           eventoStartTime.getTime() === eventoEndTime.getTime() || // Eventos de 0 duración
           eventoEndTime.getTime() <= inicioJornada.getTime(); // Termina antes o justo al inicio de la jornada
}

// Las funciones auxiliares permanecen sin cambios.
function estaEnPeriodoComida(inicioRango, finRango, comidaInicio, comidaFin) {
    return (inicioRango.getTime() >= comidaInicio.getTime() && inicioRango.getTime() < comidaFin.getTime()) ||
           (finRango.getTime() > comidaInicio.getTime() && finRango.getTime() <= comidaFin.getTime()) ||
           (inicioRango.getTime() <= comidaInicio.getTime() && finRango.getTime() >= comidaFin.getTime());
}

function agregarNuevaTarea(hoja, objNewRow, titulo, descripcion, id) {
  if (objNewRow.diferencias[0] == 0 && objNewRow.diferencias[1] == 0) return;

  var horaFinCalculada = sumarDuracion(objNewRow.horaFin, objNewRow.diferencias[1]);
  
  hoja.getRange(objNewRow.index_new + 2, 1).setValue(id ? id : "1");
  hoja.getRange(objNewRow.index_new + 2, 2).setValue(Utilities.formatDate(objNewRow.valorCelda, Session.getScriptTimeZone(), "yyyy-MM-dd"));
  hoja.getRange(objNewRow.index_new + 2, 3).setValue(Utilities.formatDate(objNewRow.horaFin, Session.getScriptTimeZone(), "HH:mm"));
  hoja.getRange(objNewRow.index_new + 2, 4).setValue(Utilities.formatDate(horaFinCalculada, Session.getScriptTimeZone(), "HH:mm"));
  hoja.getRange(objNewRow.index_new + 2, 5).setValue(titulo ? titulo : "Documentacion, refinamientos, solicitudes, DOD, ramas");
  hoja.getRange(objNewRow.index_new + 2, 6).setValue(descripcion ? limpiarHTML(descripcion) : "Se realizan actividades relacionadas a documentacion varias, como arquitectura, seguridad, refinamientos tecnicos, levantamiento de solicitudes, seguimiento del DOD y la estrategia de branching");
  hoja.getRange(objNewRow.index_new + 2, 7).setValue("");
  return true;
}


function compararHoras(celdaHora1, celdaHora2) {
  if (celdaHora1.getTime() === celdaHora2.getTime()) return undefined;

  var diferenciaMs = Math.abs(celdaHora2.getTime() - celdaHora1.getTime());
  var diferenciaMinutos = diferenciaMs / 1000 / 60;
  var diferenciaHoras = diferenciaMinutos / 60;
  Logger.log(`Diferencia entre ${Utilities.formatDate(celdaHora1, Session.getScriptTimeZone(), "HH:mm")} y ${Utilities.formatDate(celdaHora2, Session.getScriptTimeZone(), "HH:mm")}: Minutos=${diferenciaMinutos}, Horas=${diferenciaHoras}`);

  return [diferenciaHoras, diferenciaMinutos];
}

function sumarDuracion(fechaBase, minutos) {
  var msASumar = minutos * 60 * 1000;
  var nuevoInicio = new Date(fechaBase.getTime() + msASumar);
  return nuevoInicio;
}

function seTraslapan(eventoA, eventoB) {
  return (
    eventoB.getStartTime().getTime() < eventoA.getEndTime().getTime() &&
    eventoB.getEndTime().getTime() > eventoA.getStartTime().getTime()
  );
}

function limpiarHTML(html) {
  if (!html) return "";
  return html
    .replace(/<\/li>\s*/gi, '\n')
    .replace(/<li>/gi, '• ')
    .replace(/<\/?ul>/gi, '')
    .replace(/<[^>]+>/g, '')
    .trim();
}

function getRandomInt(min) {
  const max = 1000;
  return Math.floor(Math.random() * (max - min + 1)) + min;
}


function sumarHorasPorId() {
  var ss = SpreadsheetApp.getActiveSpreadsheet();
  const hoja = SpreadsheetApp.getActiveSpreadsheet().getSheetByName("EventosDiarios");

  var datos = hoja.getRange("A2:E" + hoja.getLastRow()).getValues();

  var resumen = {};
  var totalMs = 0;

  datos.forEach(function (fila) {
    var id = fila[0];
    var horaInicio = fila[2];
    var horaFin = fila[3];
    var titulo = fila[4];
    Logger.log(`Hora fin ${horaFin}`);
    if (id && titulo && horaInicio instanceof Date && horaFin instanceof Date) {
      var clave = id + "♦" + titulo;
      var duracionMs = horaFin - horaInicio;

      if (!resumen[clave]) resumen[clave] = 0;
      resumen[clave] += duracionMs;
      totalMs += duracionMs;

    }
  });

  var hojaResumen = ss.getSheetByName("Resumen");
  if (!hojaResumen) {
    hojaResumen = ss.insertSheet("Resumen");
  } else {
    hojaResumen.clear();
  }

  hojaResumen.getRange(1, 1, 1, 3).setValues([["ID", "Título", "Horas Totales"]]);

  var salida = [];
  for (var clave in resumen) {
    var partes = clave.split("♦");
    var id = partes[0];
    var titulo = partes[1];
    var duracion = resumen[clave];

    var horas = Math.floor(duracion / (1000 * 60 * 60));
    var minutos = Math.floor((duracion % (1000 * 60 * 60)) / (1000 * 60));
    var formatoTiempo = horas + ":" + (minutos < 10 ? "0" + minutos : minutos);

    salida.push([id, titulo, formatoTiempo]);
  }

  if (salida.length > 0) {
    hojaResumen.getRange(2, 1, salida.length, 3).setValues(salida);
    var filaTotal = salida.length + 4;
    var ultimaFIlaPirnt = salida.length + 1;
    Logger.log(`tOTAL DE FILA ${filaTotal}`)
    hojaResumen.getRange(filaTotal, 2).setValue("Total general");
    hojaResumen.getRange(filaTotal, 3).setValue(`=SUM(C2:C${ultimaFIlaPirnt})`);


  }
}
