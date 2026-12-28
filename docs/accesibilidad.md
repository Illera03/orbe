# Accesibilidad: auditoría WCAG 2.2 A y AA

- **Fecha:** 28 de diciembre de 2026.
- **Versión auditada:** build de producción del commit `ea65309` (PR #226 y #227).
- **Resultado:** de los 55 criterios A y AA, 26 se cumplen, 15 no se cumplen y 14 no aplican. Los fallos se corrigen
  en INT-27 (#214). Hasta entonces, Orbe **no** es conforme con WCAG 2.2 AA.
- **Falta por hacer:** la revisión con lectores de pantalla y dispositivos reales ([lista](#pendiente-de-una-persona)).

## Alcance

El atlas en escritorio (1280 × 800) y móvil (375 × 812, táctil): portada, indicador, burbujas, capas, 3D, ficha de país,
clasificación, tabla, buscador y exportación. También «Acerca de» y la página 404. Todo en los temas oscuro y claro. La
revisión manual se hizo en español; en inglés se comprobaron el idioma de la página, el título, los avisos y «Acerca de»
(que no falta ningún texto lo comprueba Vitest).

## Método

1. **axe-core 4.14** con las etiquetas `wcag2a`, `wcag2aa`, `wcag21a`, `wcag21aa`, `wcag22aa` y `best-practice` en 28
   combinaciones de vista, tamaño y tema: 0 infracciones. Las pruebas e2e usan ya las mismas etiquetas. axe no
   detecta ninguno de los fallos de abajo: que salga limpio no basta para dar un criterio por cumplido.
2. **Playwright en Chromium** (y WebKit para el foco del mapa), sin ratón y con toques: orden y visibilidad del foco,
   avisos en regiones vivas, y medidas de recorte, solape y desbordamiento.
3. **Tamaños:** 320 × 256 y 320 × 640 (400 % de zoom), 640 × 360 y 640 × 400 (200 %), móvil apaisado (667 × 375 y
   812 × 375) y el espaciado de texto de 1.4.12.
4. **Contraste** calculado con los colores de `web/src/theme/tokens.ts`. En oscuro los paneles son translúcidos: se toma
   el peor caso, con blanco detrás.
5. **Lectura del código** cuando el comportamiento no se puede provocar desde fuera.

## Criterios

Los códigos F1 a F11 remiten a [Fallos abiertos](#fallos-abiertos).

### 1. Perceptible

| Criterio | Nivel | Resultado | Prueba |
| --- | --- | --- | --- |
| 1.1.1 Contenido no textual | A | **No cumple** | F1: ríos y ciudades no tienen alternativa en texto. El resto sí: tabla del indicador y de las demás capas, texto alternativo en gráficas y mapa interior, nombre en los botones de icono, y banderas y miniaturas decorativas con `alt=""` |
| 1.2.1 Solo audio y solo vídeo (grabado) | A | No aplica | No hay audio ni vídeo |
| 1.2.2 Subtítulos (grabados) | A | No aplica | No hay audio ni vídeo |
| 1.2.3 Audiodescripción o alternativa (grabado) | A | No aplica | No hay audio ni vídeo |
| 1.2.4 Subtítulos (en directo) | AA | No aplica | No hay audio ni vídeo |
| 1.2.5 Audiodescripción (grabada) | AA | No aplica | No hay audio ni vídeo |
| 1.3.1 Información y relaciones | A | Cumple | Árbol de accesibilidad: encabezados h1 a h4 sin saltos, regiones con nombre, tabla con título y cabeceras `scope`, listas y `dl`. axe sin infracciones. Queda confirmarlo con lector de pantalla |
| 1.3.2 Secuencia significativa | A | Cumple | El orden del DOM es barra, mapa, catálogo, fuente, clasificación, leyenda y ficha, y se entiende leído seguido |
| 1.3.3 Características sensoriales | A | Cumple | Ninguna instrucción depende solo de la forma, el color o la posición (revisados los textos de `es.json`) |
| 1.3.4 Orientación | AA | Cumple | En 812 × 375 y 375 × 812 la app funciona sin pedir que se gire. Lo que se tapa en apaisado es F2 |
| 1.3.5 Propósito de la entrada | AA | No aplica | No se pide ningún dato personal |
| 1.4.1 Uso del color | A | **No cumple** | F6: en los botones de tema, proyección y 3D solo el color dice cuál está activo. Bien: coropleta y burbujas con tabla y clasificación, «Sin dato» con trama, capas con icono, flujos con flecha, series de las gráficas con distinto trazo, capital con estrella y enlaces subrayados |
| 1.4.2 Control del audio | A | No aplica | No hay sonido |
| 1.4.3 Contraste (mínimo) | AA | Cumple | Peor caso en oscuro: texto 10,8:1, secundario 5,6:1, activo 6,1:1 y aviso 5,6:1. En claro: 16,9, 7,1, 5,5 y 6,4. Etiquetas del mapa sobre su halo: 4,9:1 o más. Los controles desactivados están exentos |
| 1.4.4 Cambio de tamaño del texto | AA | **No cumple** | F2: con zoom del 200 % en 1280 × 720 y 1280 × 800, la barra tapa la cabecera de la clasificación; en 1280 × 720 y con capas en 3D, también la de la fuente |
| 1.4.5 Imágenes de texto | AA | Cumple | Todo el texto es texto; las miniaturas no llevan |
| 1.4.10 Reflujo | AA | **No cumple** | F2 y F3: a 320 px la leyenda se sale con 39 de los 55 indicadores; a 320 × 256, además, clasificación, fuente y ficha no se pueden usar. «Acerca de» sí se adapta. El mapa está exento |
| 1.4.11 Contraste no textual | AA | **No cumple** | F6: el estado activo se distingue con 1,1:1 a 1,5:1. Bien: borde de controles 3,4:1 o más, foco 3,3:1 o más, series de las gráficas 4,5:1 o más, y capas con relleno o halo a 3:1 (D69) |
| 1.4.12 Espaciado del texto | AA | **No cumple** | F3 y F11: se cortan la leyenda en móvil y los nombres de la clasificación en escritorio («Dinamarca», con capas en 3D) |
| 1.4.13 Contenido al pasar el ratón o recibir el foco | AA | **No cumple** | F5: Esc no quita ni los datos que siguen al puntero ni la explicación del botón 3D, y esta desaparece al llevar el puntero encima |

### 2. Operable

| Criterio | Nivel | Resultado | Prueba |
| --- | --- | --- | --- |
| 2.1.1 Teclado | A | **No cumple** | F1: no se puede consultar un río ni una ciudad. Lo demás sí: elegir país (buscador y clasificación), puntos y flujos (tabla), mover, acercar, girar e inclinar el mapa (flechas, `+`, `-` y Mayús + flechas), deslizador (flechas, RePág, AvPág, Inicio, Fin), reproducir (Espacio), hoja móvil (flechas, Intro) y descargas |
| 2.1.2 Sin trampas para el foco | A | Cumple | Recorrido completo con Tab en seis vistas: siempre se sale. La tabla es un `<dialog>` modal que se cierra con Esc |
| 2.1.4 Atajos de una tecla | A | Cumple | `+`, `-` y Espacio solo actúan con el foco en el mapa o en los controles del año |
| 2.2.1 Tiempo ajustable | A | No aplica | Nada caduca |
| 2.2.2 Poner en pausa, detener, ocultar | A | **No cumple** | F4: la rotación de entrada no tiene un control visible para pararla. Bien: la reproducción se pausa, los terremotos (cada 5 minutos) se quitan con su casilla y con `prefers-reduced-motion` el globo no gira |
| 2.3.1 Umbral de tres destellos | A | Cumple | Nada parpadea; a 2× el mapa cambia dos veces por segundo |
| 2.4.1 Evitar bloques | A | Cumple | Regiones `header`, `main` y `aside`, y encabezados en cada panel |
| 2.4.2 Título de la página | A | Cumple | Título propio en el atlas, «Acerca de» y el 404, en cada idioma |
| 2.4.3 Orden del foco | A | **No cumple** | F7: «Quitar indicador» y el «Reintentar» del catálogo dejan el foco en `<body>`. Bien: orden lógico, y el foco vuelve a su origen al cerrar ficha, tabla y paneles |
| 2.4.4 Propósito de los enlaces (en contexto) | A | Cumple | El texto dice la fuente o la licencia y avisa de que se abre otra pestaña; la fila o el apartado dan el contexto |
| 2.4.5 Múltiples vías | AA | Cumple | El sitio tiene el atlas y «Acerca de»: cada página enlaza a la otra y permite pasar a su versión en el otro idioma, y todas están en `sitemap.xml` |
| 2.4.6 Encabezados y etiquetas | AA | Cumple | Revisados en el árbol de accesibilidad: cada panel, grupo y control se describe por su nombre |
| 2.4.7 Foco visible | AA | Cumple | Contorno de 2 px en los controles. En el mapa es el del navegador, en el borde de la ventana: se ve en ambos temas (cambian entre 1.900 y 4.200 píxeles), aunque es fino |
| 2.4.11 Foco no tapado (mínimo) | AA | **No cumple** | F2: a 640 × 360 y 640 × 400 la barra tapa por completo la cabecera enfocada de la clasificación. A 1280 × 800, 1024 × 600 y 320 × 640 no se tapa del todo ningún control |
| 2.5.1 Gestos del puntero | A | **No cumple** | F8: en táctil, alejar, girar e inclinar el mapa exige dos dedos. Acercar sí se puede con doble toque |
| 2.5.2 Cancelación del puntero | A | Cumple | Pulsar un botón y soltar fuera no hace nada; el mapa actúa al soltar y arrastrar no elige país |
| 2.5.3 Etiqueta en el nombre | A | Cumple | Regla `label-content-name-mismatch` de axe sin infracciones, y revisión de los nombres (`EN, cambiar idioma a inglés`, `Velocidad 1×`) |
| 2.5.4 Activación por movimiento | A | No aplica | No se usan los sensores del dispositivo |
| 2.5.7 Movimientos de arrastre | AA | **No cumple** | F8: desplazar, girar e inclinar el mapa con el puntero solo se puede arrastrando. Bien: el deslizador admite clic y el asa de la hoja, un toque |
| 2.5.8 Tamaño del objetivo (mínimo) | AA | Cumple | Regla `target-size` de axe sin infracciones en las 28 combinaciones. Controles de 32 px en escritorio y 44 px en móvil |

### 3. Comprensible

| Criterio | Nivel | Resultado | Prueba |
| --- | --- | --- | --- |
| 3.1.1 Idioma de la página | A | Cumple | `lang` correcto en `/`, `/es/`, `/en/`, «Acerca de» y el 404, y cambia con el selector |
| 3.1.2 Idioma de las partes | AA | **No cumple** | F10: hay textos en inglés sin marcar en la versión española. Bien: atribuciones, nombre local del país y selector de idioma |
| 3.2.1 Al recibir el foco | A | Cumple | Recorrido con Tab en seis vistas: enfocar no cambia el contexto |
| 3.2.2 Al recibir entradas | A | Cumple | Las casillas, las listas y el deslizador cambian datos del mapa o de la tabla, sin mover el foco ni abrir nada |
| 3.2.3 Navegación coherente | AA | Cumple | La barra y los paneles mantienen el orden en todas las vistas; las dos versiones de «Acerca de» son iguales |
| 3.2.4 Identificación coherente | AA | Cumple | Lo que hace lo mismo lleva el mismo icono y el mismo nombre en todas las vistas (cerrar la ficha, reintentar) |
| 3.2.6 Ayuda coherente | A | No aplica | Ninguna página ofrece ayuda. El enlace a las incidencias de GitHub está solo en «Acerca de», en el mismo sitio en los dos idiomas |
| 3.3.1 Identificación de errores | A | Cumple | La única entrada libre es el buscador: sin resultados lo dice en texto y lo anuncia |
| 3.3.2 Etiquetas o instrucciones | A | Cumple | Buscador, deslizador, casillas y listas con nombre; el buscador anuncia que se elige con las flechas |
| 3.3.3 Sugerencia ante errores | AA | No aplica | No hay errores de entrada con una corrección conocida |
| 3.3.4 Prevención de errores (legales, financieros, datos) | AA | No aplica | No hay compromisos, pagos ni datos guardados del usuario |
| 3.3.7 Entrada redundante | A | No aplica | No hay procesos de varios pasos |
| 3.3.8 Autenticación accesible (mínimo) | AA | No aplica | No hay cuentas |

### 4. Robusto

| Criterio | Nivel | Resultado | Prueba |
| --- | --- | --- | --- |
| 4.1.2 Nombre, función, valor | A | Cumple | Nombre, función y estado (`aria-pressed`, `aria-expanded`, `aria-sort`, valor del deslizador) en el árbol de accesibilidad y el código; axe sin infracciones. Queda confirmarlo con lector de pantalla |
| 4.1.3 Mensajes de estado | AA | **No cumple** | F9: la nota de lo que el 3D oculta no se anuncia. Bien: buscador, exportación, pausa con el año, país abierto, capa en vivo caída y errores de carga |

## Fallos abiertos

| Código | Gravedad | Criterios | Qué pasa |
| --- | --- | --- | --- |
| F1 | Alta | 1.1.1, 2.1.1 | La tabla de Ríos y Ciudades solo dice que tienen demasiados elementos: sus datos se ven únicamente con el puntero |
| F2 | Alta | 1.4.4, 1.4.10, 2.4.11 | En ventanas bajas (zoom del 200 % o más, móvil apaisado) la barra superior tapa las cabeceras de clasificación y fuente; a 320 × 256 no se pueden usar y el nombre de la ficha sale con una letra por línea |
| F3 | Alta | 1.4.10, 1.4.12 | La leyenda no se parte y se sale: con 39 indicadores a 320 px y con 17 a 375 px. Se cortan la unidad y «Sin dato» |
| F4 | Alta | 2.2.2 | El globo gira sin fin al entrar. Solo para al tocar el mapa o usar una tecla en él, elegir un país o cambiar de proyección; elegir un indicador o escribir no lo para, y nada lo explica |
| F5 | Media | 1.4.13 | Los datos bajo el puntero y la explicación del 3D no se quitan con Esc |
| F6 | Media | 1.4.1, 1.4.11 | El botón activo de tema, proyección y 3D solo se distingue por un tinte de 1,2:1 a 1,4:1 |
| F7 | Media | 2.4.3 | El foco se pierde al quitar el indicador y al reintentar el catálogo |
| F8 | Media | 2.5.1, 2.5.7 | El mapa no tiene botones para acercar, alejar, desplazar, girar ni inclinar |
| F9 | Leve | 4.1.3 | «Ocultas en 3D: …» y «Sin 3D: …» aparecen sin anunciarse |
| F10 | Leve | 3.1.2 | Sin `lang="en"`: «© OpenStreetMap contributors» y los nombres de fuentes que describen («country classification», «Rivers + lake centerlines») |
| F11 | Leve | 1.4.12 | Los nombres largos de la clasificación se cortan con puntos suspensivos: entre 13 y 20 ya con el espaciado normal en los tres indicadores probados, y más al ampliarlo |

## Pendiente de una persona

No se puede dar por probado con un navegador automático. Anotar aquí la fecha, el dispositivo y el resultado.

| Qué | Cómo |
| --- | --- |
| VoiceOver en macOS con Safari (1.3.1, 4.1.2, 4.1.3) | Activarlo con Cmd + F5 y abrir `/es/`. Con VO + U, recorrer encabezados y regiones. Buscar «Mali», elegirlo con las flechas e Intro: debe anunciar los resultados y luego el país. Cerrar con Esc: el foco debe volver al buscador. Elegir un indicador, abrir «Ver como tabla» y ordenar por «Valor»: debe leer el orden. Reproducir y pausar: debe decir el año. Descargar el CSV: debe anunciar el archivo |
| NVDA en Windows con Firefox o Chrome | El mismo recorrido, con H para los encabezados y D para las regiones. Comprobar que en la lista de resultados se lee el grupo («Países», «Indicadores») |
| VoiceOver en iPhone con Safari | Ajustes > Accesibilidad > VoiceOver. Abrir un país y recorrer la ficha deslizando el dedo; activar el asa con doble toque y comprobar que se lee la acción siguiente. Mover el año con el deslizador (deslizar arriba y abajo) |
| TalkBack en Android con Chrome | El mismo recorrido que en iPhone |
| Orientación en un teléfono real (1.3.4) | Girarlo con la ficha abierta y con el catálogo abierto: todo debe seguir a mano |
| Alto contraste de Windows | Activar un tema de contraste y comprobar que se ven el foco, el botón activo y los bordes de los controles |
| Control por voz (2.5.3) | En macOS o iOS, decir «pulsar Capas», «pulsar Clasificación» y «pulsar Datos CSV» |
