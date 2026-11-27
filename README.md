# Udemy Spanish Voice

Extensión de **Microsoft Edge / Google Chrome** que lee en voz alta la **transcripción en español** de los cursos de Udemy, sincronizada con el video. Pensada para quien toma un curso en inglés pero prefiere *escucharlo* en español.

No traduce nada: usa la transcripción en español que Udemy ya ofrece y la lee con las voces que trae tu navegador (`speechSynthesis`), incluidas las voces "Natural" de Edge.

![Panel de la extensión activo](docs/panel-active.png)

> Las capturas usan una página de demostración local con la misma estructura de transcripción que Udemy, no un curso real.

## Características

- Lee el fragmento resaltado de la transcripción, el mismo que Udemy marca en morado mientras el video avanza.
- **Velocidad automática:** mide el ritmo del orador y el de tu voz, y ajusta la velocidad de lectura para que ambos duren lo mismo. Si cambias la velocidad del video (1.25×, 1.5×…), la voz se ajusta sola.
- Lee **oraciones completas**, aunque crucen varios bloques de la transcripción, para que la voz suene fluida.
- Se detiene al pausar el video y retoma en el lugar correcto al adelantar, retroceder o hacer clic en una línea de la transcripción.
- Opcionalmente **silencia el audio original** y pausa el video si la voz se atrasa.
- Abre la transcripción por ti si está cerrada.
- Panel flotante con selector de voz y opciones, que puedes minimizar.

![Panel minimizado](docs/panel-minimized.png)

## Instalación (modo desarrollador)

1. Descarga o clona este repositorio:
   ```bash
   git clone https://github.com/<tu-usuario>/UdemySpanishVoice.git
   ```
2. En Edge abre `edge://extensions` (en Chrome, `chrome://extensions`).
3. Activa el **Modo de desarrollador**.
4. Pulsa **Cargar desempaquetada** y elige la carpeta del repositorio.
5. Abre una lección de Udemy, activa la transcripción y pulsa **Activar** en el panel flotante (abajo a la izquierda).

Tras cambiar el código, pulsa **Recargar** en la página de extensiones y recarga la lección.

## Uso

1. Entra a una lección con transcripción en español (cambia el idioma de la interfaz o de los subtítulos si hace falta).
2. Pulsa **Activar**. La extensión abre la transcripción si está cerrada.
3. Dale play al video. La voz empieza a leer el fragmento resaltado.

| Opción | Qué hace |
| --- | --- |
| **Voz** | Elige entre las voces en español instaladas. Por defecto prefiere las voces "Natural". |
| **Silenciar audio original** | Silencia el video mientras la extensión está activa y lo restaura al desactivarla. |
| **Pausar el video si la voz se atrasa** | Pausa el video hasta que la voz alcance al orador. |
| **Leer por adelantado** | Agrupa varias oraciones en una sola lectura. Suena más fluido, pero la voz se adelanta al video. Desactivada por defecto. |
| **Pausas cortas en los puntos** | Dentro de una misma lectura, los puntos seguidos suenan como comas para reducir las pausas. |

## Cómo funciona

- Un *content script* (`content.js`) se ejecuta solo en `https://*.udemy.com/course/*/learn/*`.
- Cada 200 ms busca el bloque activo de la transcripción (`[data-purpose="transcript-cue-active"]`) y construye las oraciones a partir de todos los bloques.
- Calcula la velocidad del orador (caracteres por segundo de video) y la de la voz elegida (caracteres por segundo medidos al leer), y pide a `speechSynthesis` la velocidad que iguala ambas.
- Escucha los eventos `pause`, `play`, `seeking` y `ratechange` del video para detener, reanudar y recalibrar.

## Limitaciones

- No es un doblaje perfecto: la sincronización es aproximada porque la transcripción se divide en bloques.
- La calidad depende de las voces instaladas en tu navegador o sistema. Las voces "Natural" de Edge suenan mejor, pero hacen pausas más largas en cada punto.
- La extensión depende del HTML de Udemy (`data-purpose="transcript-*"`). Si Udemy lo cambia, habrá que actualizar los selectores en `SEL` dentro de `content.js`.
- La voz tarda unos 3 bloques en calibrar su velocidad al empezar o tras un salto grande.
- Si el navegador bloquea la voz, haz clic en la página y vuelve a darle play.

## Privacidad

La extensión funciona completamente en tu navegador. No envía datos a ningún servidor ni usa servicios externos. Solo usa el permiso `storage` para guardar tus preferencias (voz y opciones) en tu equipo.

## Contribuir

Las contribuciones son bienvenidas: abre un *issue* o un *pull request*. Ideas pendientes:

- Selector de velocidad manual opcional.
- Soporte para otras plataformas con transcripción (Coursera, YouTube…).
- Iconos y publicación en las tiendas de extensiones.

## Aviso

Este proyecto es independiente y no está afiliado, respaldado ni patrocinado por Udemy, Inc. "Udemy" es una marca registrada de sus respectivos propietarios. La extensión no descarga ni redistribuye contenido de los cursos: solo lee en voz alta la transcripción que ya se muestra en tu pantalla.

## Licencia

[MIT](LICENSE): libre para usar, copiar, modificar y distribuir.
