<p align="center"><a href="../README.md">English</a> · <a href="README.zh-CN.md">简体中文</a> · <a href="README.ja.md">日本語</a> · <b>Español</b></p>

<p align="center"><img src="../public/icon.svg" width="72" alt=""></p>

<h1 align="center">webdesk</h1>

<p align="center"><b>Todas tus computadoras remotas, en una sola pestaña del navegador: desde cualquier PC, teléfono o plegable.</b><br>
UU Remote · RustDesk · RDP · VNC · SSH · SFTP · agentes de programación con IA, protegidos con inicio de sesión por llave de acceso y pensados para computadoras compartidas.</p>

---

Estás en el centro de negocios de un hotel, en la laptop de un amigo o en el quiosco de la oficina, y solo tienes un
navegador. Abre tu webdesk e inicia sesión con la llave de acceso de tu teléfono. Todas las máquinas a las que puedes
llegar aparecen en una sola lista: Macs con sesión iniciada en UU Remote, PCs en tu servidor RustDesk, equipos RDP del
trabajo, un servidor Linux por SSH. Haz clic en uno y se abre en una pestaña. Cuando cierras sesión, no queda nada.

webdesk es un solo contenedor autoalojado. Cada protocolo es un [plugin](PLUGINS.md), así que agregar otro es cuestión
de una carpeta con un manifiesto y un par de archivos.

## Lo más destacado

**Una lista, muchos protocolos, muchas cuentas**
- **UU Remote (网易UU远程):** agrega todas las cuentas que quieras escaneando un código QR con la app UU del teléfono.
  - El video del escritorio va **directo de tu máquina al navegador por WebRTC**; el gateway solo se encarga de la señalización.
  - También hay una terminal remota.
- **RustDesk:** conecta todos los servidores autoalojados que quieras (OSS o Pro). El cliente web CortenDesk incluido te da
  escritorio y terminal, y los puertos de ID/relé quedan privados detrás del gateway.
- **RDP y VNC:** a través del Apache guacd incluido.
- **SSH:**
  - Una terminal de verdad (xterm.js, con una barra de teclas en el teléfono para Esc, Tab, Ctrl y flechas).
  - Un **explorador de archivos SFTP**.
  - Claves de host fijadas en el primer uso.
  - Solicitudes opcionales de contraseña y 2FA por sesión.
- **Editor de código + git:** un editor CodeMirror para archivos en cualquier equipo SSH, con:
  - árbol de archivos, pestañas, detección de conflictos al guardar y apertura rápida;
  - un panel de Git: estado, diffs, preparar (stage), commit, ramas, pull/push/fetch y clone.
- **Agentes de IA:** asigna a una conexión SSH un comando de agente (`claude`, `codex`, `orca`, `goose`, `aider`…) y su
  dispositivo obtiene un botón **Agent**. Se ejecuta en una sesión de tmux con nombre, así que el agente sigue trabajando
  después de que cierras la pestaña y puedes volver a conectarte desde otra computadora.

**Espacios de trabajo de agentes: agentes de IA en el servidor de webdesk**
- **Qué es:** una conexión de **espacio de trabajo de agente** ejecuta Claude Code, Codex, OpenCode o una shell simple
  **en el propio servidor de webdesk**, en una sesión de tmux que sigue corriendo después de que cierras la pestaña.
- **Alcance:** cada espacio de trabajo recibe un token MCP limitado a las conexiones que indiques, así que el agente puede
  hacer `ssh_exec` y editar archivos en tus servidores, y nada más.
- **Aislamiento:**
  - En el contenedor, los espacios de trabajo se ejecutan como un usuario aparte, sin privilegios, con su propio volumen
    `/workspaces`.
  - No pueden leer los datos ni las claves de webdesk, ni los secretos de otros usuarios.
  - El plugin está desactivado de forma predeterminada y es solo para administradores.
- **CLI de agentes:** las CLI y Chromium no están en la imagen; se descargan al usarlas por primera vez en el volumen `/tools`, o desde **Admin → Complementos**. Agrega una
  clave de API por espacio de trabajo o inicia sesión desde la terminal.

**Deja que los agentes de IA hagan el trabajo de operaciones, con seguridad**
- **Servidor MCP:** webdesk es un servidor MCP en `/mcp`, así que Claude Code, Codex o cualquier cliente MCP puede listar
  tus conexiones y, en los equipos que permitas, ejecutar comandos (`ssh_exec`) y leer y escribir archivos.
- **Tokens:** personales, creados en tu propio dispositivo, limitados a las conexiones y permisos (lectura / ejecución /
  archivos) que elijas, y con vencimiento. Solo se guarda un hash.
- **Auditoría:** cada llamada tiene límite de frecuencia, se registra junto con su comando y aparece en **Inicio de sesión y
  seguridad**.
- **Extensible:** los plugins agregan sus propias herramientas para agentes.

```bash
claude mcp add --transport http webdesk https://desk.example.com/mcp --header "Authorization: Bearer wd_…"
```

**Seguro en computadoras en las que no confías**
- **Llaves de acceso:** elige “usar un teléfono o tableta”, escanea el código QR y no escribirás nada secreto en el teclado
  compartido. También puedes usar el inicio de sesión con Google (solo cuentas vinculadas) y contraseña + TOTP.
- **“¿De quién es esta computadora?”** se pregunta después de cada inicio de sesión.
  - **Computadora compartida:** el portapapeles y la transferencia de archivos quedan desactivados, y tu sesión se cierra
    tras 15 minutos de inactividad.
  - Más adelante puedes restringir una sesión de confianza a compartida, pero no al revés.
- **Las credenciales nunca llegan al navegador.** Los tokens de UU, las contraseñas de los equipos y las contraseñas de
  dispositivos de RustDesk se cifran con AES-256-GCM en el gateway.
- **Cerrar sesión** cierra todas las sesiones remotas y borra los datos del sitio en el navegador. **Cerrar sesión en todas
  partes** también termina las sesiones en otras computadoras.
- **Verificación de solicitudes y encabezados:** CSP estricta, un token CSRF y verificación de `Origin` en cada escritura, y
  verificación de cookie y `Origin` en cada WebSocket.

**Multiusuario**
- **Usuarios:** los administradores invitan a otras personas con enlaces de un solo uso. ¿Perdiste una llave de acceso?
  Envía un enlace de recuperación.
- **Compartir:** comparte una conexión con usuarios específicos o con todos. **Puede usar** significa solo conectarse.
  **Puede administrar** también permite editarla y volver a iniciar sesión en la cuenta. Los usuarios con quienes compartes
  se conectan con las credenciales guardadas por el propietario, pero nunca las ven.
- **Registro de auditoría:** el gateway registra el usuario y el propietario de la conexión de cada sesión. Los plugins
  pueden suscribirse a los eventos `session.open` / `session.close` para crear registros de auditoría o notificaciones.

**Idiomas**
- English, 简体中文, 繁體中文, 日本語, 한국어 y Español, incluidos los visores de los plugins (terminal, explorador de
  archivos, editor).
- Antes de iniciar sesión sigue el idioma del navegador; después puedes elegir uno, y se guarda en tu cuenta.

**Temas**
- Elige un tema fijo o asigna un tema claro y otro oscuro según la configuración del sistema. Puedes ajustar los colores, el estilo de las ventanas y la paleta de la terminal.
- Para combinar el tema con el icono de la aplicación, descarga [Mint Cursor](mint-cursor.webdesk-theme.json), impórtalo en **Ajustes → Apariencia → Importar** y selecciónalo.
- Se guardan en tu cuenta, así que te acompañan en cualquier computadora. Las terminales siguen el tema.

**Teléfonos y plegables**
- **Teléfono plegado:** una barra de pestañas inferior, sesiones a pantalla completa y la barra de herramientas de la sesión
  al alcance del pulgar. Ajustado para el iPhone Duo: ≈466 pt de ancho plegado, ≈626 pt desplegado.
- **Desplegado o tableta:** un riel de iconos. En horizontal, las sesiones ocupan toda la pantalla.
- **Escritura:** un puente de teclado en pantalla para escritorios remotos, y terminales que ajustan su tamaño al teclado
  en pantalla.
- **Instalación:** agrégalo a la pantalla de inicio para usarlo como app a pantalla completa.

## Inicio rápido

```bash
docker run -d --name webdesk -p 8080:8080 -v webdesk-data:/data -v webdesk-workspaces:/workspaces \
  -e WEBREMOTE_PUBLIC_URL=https://desk.example.com -e WEBREMOTE_TRUST_PROXY=1 \
  ghcr.io/iebb/webdesk:latest
docker logs webdesk        # prints a one-time setup link
```

Ponlo detrás de HTTPS: las llaves de acceso necesitan un certificado real. La configuración más simple es el
[archivo compose de Caddy](../deploy/docker-compose.yml) incluido, que obtiene los certificados automáticamente:

```bash
cd deploy && echo "DOMAIN=desk.example.com" > .env && docker compose up -d && docker compose logs webdesk
```

Abre el enlace de configuración, agrega una llave de acceso (esa cuenta será la de administrador) y luego:
1. **Conexiones → Agregar conexión** para cada cuenta o servidor que tengas.
2. **Administración → Usuarios** para invitar a otras personas.
3. **Administración → Inicio de sesión con Google** si lo quieres.

### Dónde alojarlo

webdesk necesita un contenedor siempre encendido, WebSockets de larga duración, un volumen pequeño y HTTPS en tu dominio.
Las sesiones de UU envían el video del navegador al equipo directamente, así que casi no usan ancho de banda del gateway.
El tráfico de RDP/VNC/SSH y de RustDesk sí pasa por el gateway.

| Opción | Veredicto |
|---|---|
| **Un VPS pequeño de cualquier proveedor** | La mejor opción. Elige una región cercana a quienes lo usen. 1 vCPU / 1 GB basta para escritorios remotos y SSH; usa 2 vCPU / 4 GB para navegadores sin interfaz o espacios de trabajo de agentes. Sin límites de WebSocket; instala Tailscale en el equipo para llegar a máquinas en redes privadas. |
| **Un servicio de contenedores administrado con volúmenes** (p. ej. Fly.io) | Buena opción. El tráfico saliente suele cobrarse por GB y las sesiones se reconectan al volver a desplegar. |
| **Un nivel ARM gratuito** (p. ej. Oracle Cloud) | Gratis cuando hay capacidad. La imagen funciona en arm64. |
| Servidor en casa + Cloudflare Tunnel | Funciona, pero los términos del plan gratuito de Cloudflare restringen el tráfico similar a video. |
| Cloud Run, Render gratuito, Tailscale Funnel | Evítalos. Cloud Run corta las conexiones a los 60 minutos, Render gratuito se suspende y Funnel no puede usar tu propio dominio (las llaves de acceso lo necesitan). |

## Configuración

| Variable | Predeterminado | |
|---|---|---|
| `WEBREMOTE_PUBLIC_URL` | (de la solicitud) | Origen público. Configúralo en producción; lo usan las llaves de acceso y el inicio de sesión con Google. |
| `WEBREMOTE_TRUST_PROXY` | desactivado | Confía en los encabezados `X-Forwarded-*`. Actívalo solo detrás de tu propio proxy. |
| `WEBREMOTE_MASTER_KEY` | se genera en `/data` | 32 bytes, base64. Cifra los secretos guardados. |
| `WEBREMOTE_IDLE_MIN` / `WEBREMOTE_ABSOLUTE_HOURS` | 15 / 8 | Tiempos de espera de la sesión. |
| `WEBDESK_PLUGIN_DIRS` | `/data/plugins` | Carpetas de plugins adicionales, separadas por dos puntos. |
| `WEBDESK_SFTP_MAX_UPLOAD_MB` | 2048 | Límite de subida por SFTP. |
| `WEBREMOTE_RECORDING_DIR` | desactivado | Grabaciones de sesión de guacd para RDP/VNC. |
| `GOOGLE_CLIENT_ID` / `GOOGLE_CLIENT_SECRET` | ninguno | O configúralos en **Administración**. |

## Actualizar desde la web

En **Admin → Actualizaciones** ves la versión en uso, el commit más reciente de la rama configurada y los cambios entre ambos. Al pulsar **Actualizar ahora**, el host compila ese commit, reinicia webdesk y comprueba que funcione. Si la nueva versión no arranca bien, vuelve automáticamente a la imagen anterior.

La pasarela nunca tiene acceso a Docker. El trabajo lo hace un pequeño servicio del host, [`deploy/updater`](../deploy/updater):

1. Ejecuta `sudo sh deploy/updater/install.sh <url-del-repo> main`.
2. Añade dos volúmenes al servicio `webdesk` y usa una imagen compilada localmente:
   - `./updates/inbox:/updates/inbox`
   - `./updates/outbox:/updates/outbox:ro`

Solo se despliegan commits de esa rama de ese repositorio. Para actualizar, un administrador tiene que haber iniciado sesión en los últimos 10 minutos.

## Plugins

| Plugin | Protocolos | Acciones |
|---|---|---|
| [`uu`](../plugins/uu) | Cuentas de UU Remote | Escritorio · Terminal |
| [`rustdesk`](../plugins/rustdesk) | Servidores RustDesk | Escritorio · Terminal |
| [`guacamole`](../plugins/guacamole) | Equipos RDP y VNC | Escritorio |
| [`ssh`](../plugins/ssh) | Equipos SSH | Terminal · Editor (git) · Archivos (SFTP) · Agente |
| [`workspace`](../plugins/workspace) | Espacios de trabajo de agentes en el servidor | Abrir (Claude Code / Codex / OpenCode / shell). Desactivado de forma predeterminada. |

Para agregar el tuyo, coloca una carpeta en `/data/plugins` y reinicia. Un plugin puede agregar:
- protocolos con cualquier cantidad de acciones;
- rutas de API JSON;
- ganchos de eventos (auditoría, notificaciones, medición);
- configuración de administración;
- fuentes CSP adicionales para sus propias páginas.

El SDK del navegador te da una terminal, un explorador de archivos y tarjetas de solicitud. Consulta **[PLUGINS.md](PLUGINS.md)**.

## Cómo funciona

```
 browser (any PC / phone)                         webdesk container                          your machines
 ───────────────────────                ──────────────────────────────────────         ─────────────────────
 UI + plugin viewers  ── HTTPS / WSS ──▶  Node gateway: auth, users, sharing,  ──────▶  UU cloud signaling
                                          encrypted secrets, plugin host                (video: browser ⇄ host P2P/TURN)
                                               ├─ uu        ─────────────────────────▶  RustDesk hbbs/hbbr
                                               ├─ rustdesk  (WebSocket proxy)          RDP / VNC hosts
                                               ├─ guacamole ─▶ guacd (in container) ─▶  SSH hosts (terminal, SFTP, agents)
                                               └─ ssh       (ssh2, pure JS)
```

## Desarrollo

```bash
npm install
docker compose -f dev/docker-compose.yml up -d     # guacd, an SSH target (127.0.0.1:2222), a RustDesk server
WEBREMOTE_INSECURE_COOKIE=1 npm start              # http://127.0.0.1:8443, prints a setup link
npm test                                           # unit tests + end-to-end auth, passkey, sharing, plugin tests
```

## Límites y notas

- **UU Remote:** el adaptador es una implementación no oficial (un port de
  [VallierDev/uu-remote-linux](https://github.com/VallierDev/uu-remote-linux)) y no está afiliado con NetEase.
  - Úsalo solo con tus propias cuentas.
  - Las cuentas gratuitas de UU permiten una sola sesión remota a la vez, compartida entre todas las personas que usan esa
    cuenta.
  - Al iniciar sesión, el gateway se registra en tu cuenta como un dispositivo Windows.
  - La transferencia de archivos y el portapapeles de UU aún no están portados.
  - En los teléfonos, el teclado en pantalla solo envía ASCII en las sesiones de UU.
- **Orca y herramientas similares:** Orca (stablyai/orca) no tiene un cliente web público ni un protocolo documentado, así
  que se admite ejecutando `orca` como **Agente** SSH. Lo mismo vale para Claude Code, Codex, Goose y Aider.

## Licencia

webdesk y sus plugins oficiales usan la licencia **MIT**. Los plugins que usan la interfaz de plugins pueden tener cualquier licencia, incluso cerrada. Las excepciones son el plugin de UU (GPL-3.0, por ser un port de código GPL) y el cliente CortenDesk incluido en el plugin de RustDesk (AGPL-3.0); ambos quedan limitados a su plugin. Consulta [LICENSING.md](../LICENSING.md). Componentes incluidos:

| Componente | Licencia |
|---|---|
| Cliente web CortenDesk (`plugins/rustdesk/public/vendor/rdclient`) | AGPL-3.0 |
| Plugin UU | GPL-3.0 |
| Cliente Apache Guacamole | Apache-2.0 |
| xterm.js | MIT |
| CodeMirror 5 | MIT |
| Google Sans, Google Sans Code | SIL OFL 1.1 |
| ssh2 | MIT |
