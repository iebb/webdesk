<p align="center"><a href="../README.md">English</a> · <a href="README.zh-CN.md">简体中文</a> · <a href="README.ja.md">日本語</a> · <b>Español</b></p>

<p align="center">
  <picture>
    <source media="(prefers-color-scheme: dark)" srcset="logo-dark.svg">
    <img src="logo-light.svg" alt="webdesk" width="330">
  </picture>
</p>

<p align="center"><b>Todos tus equipos remotos, servidores y bases de datos en una pestaña del navegador.</b></p>

<p align="center">
  <a href="https://github.com/iebb/webdesk/actions/workflows/ci.yml"><img src="https://github.com/iebb/webdesk/actions/workflows/ci.yml/badge.svg?branch=main" alt="CI"></a>
  <a href="../LICENSING.md"><img src="https://img.shields.io/badge/license-MIT-25e5c3" alt="MIT"></a>
  <a href="https://github.com/iebb/webdesk/pkgs/container/webdesk"><img src="https://img.shields.io/badge/image-amd64%20%7C%20arm64-0b1230" alt="Docker: amd64, arm64"></a>
</p>

<p align="center"><a href="#inicio-rápido">Inicio rápido</a> · <a href="#a-qué-puedes-conectarte">Funciones</a> · <a href="#seguridad">Seguridad</a> · <a href="#documentación">Documentación</a> · <a href="#contribuir">Contribuir</a></p>

<p align="center">
  <picture>
    <source media="(prefers-color-scheme: dark)" srcset="images/resources.webp">
    <img src="images/resources-light.webp" alt="webdesk">
  </picture>
</p>

webdesk es una puerta de acceso autoalojada a los equipos que usas. Inicia sesión con una llave de acceso desde cualquier navegador y tendrás en una sola lista tus escritorios remotos, servidores SSH, bases de datos y agentes de IA. Haz clic en uno y se abre en una pestaña. No hay que instalar nada en el equipo que tienes delante, y al cerrar sesión no queda rastro en él.

## Por qué webdesk

- **Pensado para equipos en los que no confías.** Aprueba el inicio de sesión en tu teléfono y no escribas contraseñas en un teclado compartido. En un equipo compartido, el portapapeles y la transferencia de archivos quedan desactivados y las sesiones inactivas terminan solas.
- **Todo en un solo lugar.** Escritorios remotos, terminales, archivos, un editor de código con git y consolas de bases de datos, con tantas cuentas y servidores como quieras.
- **Tu servidor, tus datos.** Un contenedor que ejecutas tú. Las contraseñas y claves se cifran allí y nunca llegan al navegador.
- **De guardia cuando no estás.** Las terminales siguen en ejecución al cerrar la pestaña o perder la conexión. webdesk vigila tus servidores y te avisa cuando uno deja de responder o se llena.
- **Listo para agentes de IA.** Da acceso solo a las conexiones que elijas, aprueba los pasos delicados en el chat y reproduce todo lo que hizo el agente.
- **Hecho para ampliarse.** Cada protocolo es un plugin y puedes escribir los tuyos.

## A qué puedes conectarte

| Tipo | Conexión | Qué ofrece |
|---|---|---|
| **Escritorios remotos** | UU Remote (网易UU远程), RustDesk, RDP, VNC | Escritorio. UU y RustDesk también tienen terminal; UU, transferencia de archivos. |
| **Servidores** | Cualquier host SSH | Terminal, archivos SFTP, editor de código con git, monitor en vivo, contenedores Docker, vistas previas de aplicaciones web, agentes de programación en tmux. También con hosts de salto. |
| **Bases de datos** | MySQL, MariaDB, PostgreSQL, MongoDB, Redis, SQLite | Consola de consultas, explorador de esquemas, exportación a CSV y JSON. Solo lectura salvo que permitas cambios. |
| **Redes** | Tailscale | Tus dispositivos y su estado. Agrega cualquiera con un clic. |
| **Navegadores** | Chromium sin interfaz o cualquier endpoint de DevTools | Un navegador en vivo que compartes con tus agentes |
| **Agentes** | Claude Code, Codex, OpenCode | Espacios de trabajo en tu servidor que siguen activos al cerrar la pestaña |

## Un vistazo

<table>
<tr>
<td width="50%"><img src="images/terminal.webp" alt="Terminales que siguen tu tema"><br><sub>Terminales que siguen tu tema</sub></td>
<td width="50%"><img src="images/editor.webp" alt="Edita archivos y haz commits por SSH"><br><sub>Edita archivos y haz commits por SSH</sub></td>
</tr>
<tr>
<td width="50%"><img src="images/monitor.webp" alt="Mira cómo va un servidor sin instalar nada en él"><br><sub>Mira cómo va un servidor sin instalar nada en él</sub></td>
<td width="50%"><img src="images/preview.webp" alt="Abre aplicaciones web que solo se ejecutan en el servidor, como un servidor de desarrollo"><br><sub>Abre aplicaciones web que solo se ejecutan en el servidor, como un servidor de desarrollo</sub></td>
</tr>
<tr>
<td width="50%"><img src="images/containers.webp" alt="Mira tus contenedores, lee sus registros y abre una consola dentro"><br><sub>Mira tus contenedores, lee sus registros y abre una consola dentro</sub></td>
<td width="50%"><img src="images/tasks.webp" alt="Haz que un agente revise tus servidores cada mañana"><br><sub>Haz que un agente revise tus servidores cada mañana</sub></td>
</tr>
<tr>
<td width="50%"><img src="images/database.webp" alt="Consulta bases de datos, solo lectura por defecto"><br><sub>Consulta bases de datos, solo lectura por defecto</sub></td>
<td width="50%"><img src="images/activity.webp" alt="Reproduce paso a paso lo que hizo un agente"><br><sub>Reproduce paso a paso lo que hizo un agente</sub></td>
</tr>
<tr>
<td width="50%"><img src="images/themes.webp" alt="Más de 20 temas y un editor de temas"><br><sub>Más de 20 temas y un editor de temas</sub></td>
<td width="50%"><img src="images/theme-luna.webp" alt="Algunos traen recuerdos"><br><sub>Algunos traen recuerdos</sub></td>
</tr>
</table>

<p align="center"><img src="images/phone.webp" alt="También funciona en el teléfono: agrégalo a la pantalla de inicio para usarlo a pantalla completa." width="260"><br><sub>También funciona en el teléfono: agrégalo a la pantalla de inicio para usarlo a pantalla completa.</sub></p>

## Inicio rápido

Necesitas un servidor con Docker, un dominio que apunte a él y los puertos 80 y 443 abiertos. HTTPS se configura solo.

```bash
git clone https://github.com/iebb/webdesk.git && cd webdesk/deploy
echo "DOMAIN=desk.example.com" > .env
docker compose up -d
docker compose logs webdesk        # muestra un enlace de configuración de un solo uso
```

Abre el enlace y agrega una llave de acceso. Esa cuenta será la administradora. Después:

1. Elige **Conexiones → Agregar conexión** para cada equipo o cuenta. También puedes importar desde Termius, PuTTY, MobaXterm, Remmina, archivos `.rdp` o tu configuración SSH.
2. Si compartes el servidor, invita a otras personas en **Administración → Usuarios**.

Con 1 CPU y 1 GB de memoria basta para escritorios remotos y SSH. Calcula 2 CPU y 4 GB si usas navegadores sin interfaz o espacios de trabajo de agentes. Para usar tu propio proxy, y para copias de seguridad, actualizaciones y ajustes, consulta la [guía de despliegue](DEPLOYMENT.md).

## Para agentes de IA

webdesk es un servidor MCP, así que Claude Code, Codex o cualquier otro cliente MCP puede trabajar en tus equipos a través de él. Crea un token en **Ajustes** y elige qué conexiones puede usar y si puede leer, ejecutar comandos o modificar archivos.

```bash
claude mcp add --transport http webdesk https://desk.example.com/mcp --header "Authorization: Bearer wd_…"
```

Los comandos que ejecuta un agente quedan registrados y su trabajo se puede reproducir después. webdesk también incluye un asistente, que pide permiso antes de ejecutar un comando o modificar un archivo. También puede trabajar con horario, por ejemplo revisar los registros cada mañana, y avisarte solo cuando algo requiera atención.

## Seguridad

- Llaves de acceso, inicio de sesión con Google, o contraseña con código de autenticación
- Secretos cifrados con AES-256-GCM en tu servidor, y claves de host SSH fijadas
- Política de seguridad de contenido estricta, con comprobación de CSRF y de origen en cada cambio
- Los espacios de trabajo de agentes, los navegadores y la decodificación de escritorios remotos se ejecutan con usuarios distintos y sin privilegios

webdesk no ha pasado una auditoría de seguridad independiente. [SECURITY.md](../SECURITY.md) explica el diseño, sus límites y cómo informar de un problema en privado.

## Cómo funciona

```mermaid
flowchart LR
  B["Cualquier navegador"] <-->|HTTPS| W["webdesk<br/>inicio de sesión, usuarios, secretos cifrados, plugins"]
  A["Agentes de IA"] -->|MCP| W
  W <--> H["RDP · VNC · SSH<br/>bases de datos · RustDesk"]
  B <-->|"WebRTC: vídeo directo"| U["Dispositivos UU Remote"]
  W -.-> U
```

El vídeo de UU va directo del dispositivo a tu navegador. RustDesk también puede conectarse directamente. Todo lo demás pasa por tu servidor.

## Documentación

Estos documentos están en inglés.

- [Funciones en detalle](FEATURES.md): todas las funciones, plugins y límites conocidos
- [Despliegue](DEPLOYMENT.md): alojamiento, ajustes, relé, copias de seguridad y actualizaciones
- [Plugins](PLUGINS.md): crea tu propio protocolo, página o herramienta para agentes
- [Arquitectura](ARCHITECTURE.md): cómo se organiza el código
- [Cambios](../CHANGELOG.md): qué ha cambiado

## Contribuir

Se agradecen informes de errores, correcciones, traducciones y plugins. Consulta [CONTRIBUTING.md](../CONTRIBUTING.md).

## Licencia

webdesk tiene licencia [MIT](../LICENSE) y los plugins pueden usar cualquier licencia. Dos plugins incluidos contienen código copyleft: el de UU es GPL-3.0, y el cliente web del plugin de RustDesk es AGPL-3.0. Los detalles están en [LICENSING.md](../LICENSING.md).

webdesk es un proyecto independiente. No está afiliado a NetEase, RustDesk ni a ningún otro producto al que se conecta.
