const API_URL = "http://localhost:8080/api";

// ==========================================
// ESTADO GLOBAL
// ==========================================
let sesion = { autenticado: false, usuario: null, roles: [] };
let registroEnEdicion = null; // { tipo: 'clientes'|'empleados'|'perfiles'|'proyectos', id }
let seccionActiva = null;

let cacheClientes = [];
let cacheEmpleados = [];
let clientesAccesibles = true; // se pone en false si el backend responde 403 a GET /clientes

const ROLES_POR_SECCION = {
    clientes: ["ROLE_ADMIN"],
    empleados: ["ROLE_ADMIN", "ROLE_EMPLEADO"],
    perfiles: ["ROLE_ADMIN", "ROLE_EMPLEADO"],
    proyectos: ["ROLE_ADMIN", "ROLE_EMPLEADO", "ROLE_CLIENTE"]
};

document.addEventListener("DOMContentLoaded", () => {
    verificarSesion();

    // Enter para enviar formularios de auth
    document.getElementById("login-password").addEventListener("keydown", e => { if (e.key === "Enter") iniciarSesion(); });
    document.getElementById("reg-password2").addEventListener("keydown", e => { if (e.key === "Enter") registrarUsuario(); });
});

// ==========================================
// HELPER DE RED (siempre con credenciales, la sesión vive en una cookie)
// ==========================================
async function apiFetch(path, options = {}) {
    return fetch(`${API_URL}${path}`, {
        credentials: "include",
        headers: { "Content-Type": "application/json", ...(options.headers || {}) },
        ...options
    });
}

// ==========================================
// AUTENTICACIÓN
// ==========================================
async function verificarSesion() {
    try {
        const r = await apiFetch("/auth/perfil");
        if (!r.ok) { mostrarVista("login"); return; }
        const data = await r.json();
        sesion = {
            autenticado: true,
            usuario: data.usuarioActual || data.usuario,
            roles: normalizarRoles(data.roles)
        };
        entrarAlaApp();
    } catch (e) {
        mostrarVista("login");
    }
}

// El backend puede no incluir "roles" todavía (ver nota en el chat) — si no vienen,
// se asume el rol más bajo (CLIENTE) para no exponer secciones de más por error.
function normalizarRoles(roles) {
    if (!roles || !Array.isArray(roles) || roles.length === 0) return ["ROLE_CLIENTE"];
    return roles.map(r => (r.startsWith("ROLE_") ? r : `ROLE_${r}`));
}

async function iniciarSesion() {
    ocultarFeedback("login-feedback");
    const username = document.getElementById("login-usuario").value.trim();
    const password = document.getElementById("login-password").value;

    if (!username || !password) {
        mostrarFeedback("login-feedback", "alerta", "Ingresa usuario y contraseña.");
        return;
    }

    try {
        const r = await apiFetch("/auth/login", { method: "POST", body: JSON.stringify({ username, password }) });
        const data = await r.json();

        if (!r.ok) {
            mostrarFeedback("login-feedback", "error", data.error || "No se pudo iniciar sesión.");
            return;
        }

        sesion = { autenticado: true, usuario: data.usuario, roles: normalizarRoles(data.roles) };
        entrarAlaApp();
    } catch (e) {
        mostrarFeedback("login-feedback", "error", "Error de conexión con el servidor (revisa CORS y que Spring esté corriendo).");
    }
}

async function registrarUsuario() {
    ocultarFeedback("registro-feedback");
    const username = document.getElementById("reg-usuario").value.trim();
    const email = document.getElementById("reg-correo").value.trim();
    const password = document.getElementById("reg-password").value;
    const password2 = document.getElementById("reg-password2").value;
    const rol = document.getElementById("reg-rol").value;

    if (!username || !email || !password) {
        mostrarFeedback("registro-feedback", "alerta", "Completa todos los campos.");
        return;
    }
    if (password !== password2) {
        mostrarFeedback("registro-feedback", "alerta", "Las contraseñas no coinciden.");
        return;
    }

    try {
        const r = await apiFetch("/auth/registro", { method: "POST", body: JSON.stringify({ username, email, password, rol }) });
        const data = await r.json();

        if (!r.ok) {
            const mensaje = typeof data === "object" ? Object.values(data).join(" · ") : "No se pudo registrar.";
            mostrarFeedback("registro-feedback", "error", mensaje);
            return;
        }

        mostrarFeedback("registro-feedback", "exito", "Cuenta creada. Ahora inicia sesión.");
        setTimeout(() => mostrarVista("login"), 900);
    } catch (e) {
        mostrarFeedback("registro-feedback", "error", "Error de conexión con el servidor.");
    }
}

async function cerrarSesion() {
    try { await apiFetch("/auth/logout", { method: "POST" }); } catch (e) { /* sigue igual aunque falle */ }
    sesion = { autenticado: false, usuario: null, roles: [] };
    document.getElementById("vista-app").classList.add("hidden");
    document.getElementById("login-usuario").value = "";
    document.getElementById("login-password").value = "";
    mostrarVista("login");
}

// ==========================================
// NAVEGACIÓN ENTRE VISTAS (login / registro / app)
// ==========================================
function mostrarVista(nombre) {
    document.getElementById("vista-login").classList.toggle("hidden", nombre !== "login");
    document.getElementById("vista-registro").classList.toggle("hidden", nombre !== "registro");
    ocultarFeedback("login-feedback");
    ocultarFeedback("registro-feedback");
}

function entrarAlaApp() {
    document.getElementById("vista-login").classList.add("hidden");
    document.getElementById("vista-registro").classList.add("hidden");
    document.getElementById("vista-app").classList.remove("hidden");

    document.getElementById("topbar-usuario").textContent = sesion.usuario || "usuario";
    document.getElementById("topbar-rol").textContent = rolPrincipal().replace("ROLE_", "");

    aplicarPermisosDeNavegacion();

    const primeraSeccionVisible = Object.keys(ROLES_POR_SECCION).find(tieneAccesoASeccion);
    if (primeraSeccionVisible) cambiarSeccion(primeraSeccionVisible);

    cargarTodo();
}

function rolPrincipal() {
    if (sesion.roles.includes("ROLE_ADMIN")) return "ROLE_ADMIN";
    if (sesion.roles.includes("ROLE_EMPLEADO")) return "ROLE_EMPLEADO";
    return "ROLE_CLIENTE";
}

function tieneAccesoASeccion(seccion) {
    return ROLES_POR_SECCION[seccion].some(r => sesion.roles.includes(r));
}

function aplicarPermisosDeNavegacion() {
    document.querySelectorAll(".nav-btn[data-target]").forEach(btn => {
        const roles = btn.dataset.roles.split(",");
        const visible = roles.some(r => sesion.roles.includes(r));
        btn.classList.toggle("hidden", !visible);
    });

    // Proyectos en modo solo-lectura para clientes (el backend hoy permite más,
    // pero la interfaz restringe la edición para ese rol — ver nota en el chat)
    const soloLectura = rolPrincipal() === "ROLE_CLIENTE";
    document.getElementById("panelform-proyectos").classList.toggle("hidden", soloLectura);
    document.getElementById("aviso-solo-lectura-proyectos").classList.toggle("hidden", !soloLectura);
    document.getElementById("layout-proyectos").style.gridTemplateColumns = soloLectura ? "1fr" : "";
}

function cambiarSeccion(nombre) {
    if (!tieneAccesoASeccion(nombre)) return;
    seccionActiva = nombre;

    document.querySelectorAll(".seccion-entidad").forEach(s => s.classList.add("hidden"));
    document.getElementById(`seccion-${nombre}`).classList.remove("hidden");

    document.querySelectorAll(".nav-btn[data-target]").forEach(btn => {
        btn.classList.toggle("activo", btn.dataset.target === nombre);
    });
}

// ==========================================
// CARGA GENERAL
// ==========================================
function cargarTodo() {
    if (tieneAccesoASeccion("clientes")) {
        cargarClientes();
    } else if (tieneAccesoASeccion("proyectos") && rolPrincipal() !== "ROLE_CLIENTE") {
        // Rol EMPLEADO: no tiene acceso a /api/clientes pero sí crea proyectos.
        // poblarSelectorClientes() detecta el 403 y activa el campo manual de ID.
        poblarSelectorClientes();
    }
    if (tieneAccesoASeccion("empleados") || tieneAccesoASeccion("perfiles") || tieneAccesoASeccion("proyectos")) cargarEmpleados();
    if (tieneAccesoASeccion("perfiles")) cargarPerfiles();
    if (tieneAccesoASeccion("proyectos")) cargarProyectos();
}

async function manejarNoAutenticado(respuesta) {
    if (respuesta.status === 401) {
        await cerrarSesion();
        return true;
    }
    return false;
}

// ==========================================
// UTILIDADES DE UI
// ==========================================
function mostrarFeedback(id, tipo, mensaje) {
    const el = document.getElementById(id);
    el.className = `feedback feedback-${tipo} feedback-visible`;
    el.textContent = mensaje;
}
function ocultarFeedback(id) {
    const el = document.getElementById(id);
    el.className = "feedback";
    el.textContent = "";
}
function sacudir(id) {
    const el = document.getElementById(id);
    el.classList.remove("sacudir");
    requestAnimationFrame(() => el.classList.add("sacudir"));
}
function actualizarContador(id, n) {
    const el = document.getElementById(id);
    if (el) el.textContent = n;
}
function fichaVacia(mensaje) {
    return `<div class="estado-vacio">${mensaje}</div>`;
}
function iniciarEdicion(tipo, id, tituloFormId, insigniaId, panelId, btnCancelarId, accent) {
    registroEnEdicion = { tipo, id };
    document.getElementById(tituloFormId).textContent = `Editando`;
    const insignia = document.getElementById(insigniaId);
    insignia.textContent = `#${id}`;
    insignia.classList.remove("hidden");
    document.getElementById(panelId).classList.add("modo-edicion");
    document.getElementById(btnCancelarId).classList.remove("hidden");
    document.getElementById(`seccion-${tipo}`).scrollIntoView({ behavior: "smooth", block: "start" });
}
function terminarEdicion(tipo, tituloFormId, insigniaId, panelId, btnCancelarId, tituloBase) {
    registroEnEdicion = null;
    document.getElementById(tituloFormId).textContent = tituloBase;
    document.getElementById(insigniaId).classList.add("hidden");
    document.getElementById(panelId).classList.remove("modo-edicion");
    document.getElementById(btnCancelarId).classList.add("hidden");
}

function cancelarEdicion(tipo) {
    if (tipo === "clientes") { terminarEdicion("clientes", "form-titulo-clientes", "insignia-clientes", "panelform-clientes", "btn-cancelar-clientes", "Nuevo cliente"); limpiarFormularioCliente(); }
    if (tipo === "empleados") { terminarEdicion("empleados", "form-titulo-empleados", "insignia-empleados", "panelform-empleados", "btn-cancelar-empleados", "Nuevo empleado"); limpiarFormularioEmpleado(); }
    if (tipo === "perfiles") { terminarEdicion("perfiles", "form-titulo-perfiles", "insignia-perfiles", "panelform-perfiles", "btn-cancelar-perfiles", "Nuevo perfil"); limpiarFormularioPerfil(); }
    if (tipo === "proyectos") { terminarEdicion("proyectos", "form-titulo-proyectos", "insignia-proyectos", "panelform-proyectos", "btn-cancelar-proyectos", "Nuevo proyecto"); limpiarFormularioProyecto(); }
}

// ==========================================
// CLIENTES
// ==========================================
async function cargarClientes() {
    try {
        const r = await apiFetch("/clientes");
        if (await manejarNoAutenticado(r)) return;
        if (r.status === 403) { cacheClientes = []; renderizarClientes([]); return; }
        cacheClientes = r.ok ? await r.json() : [];
    } catch (e) { cacheClientes = []; }
    renderizarClientes(cacheClientes);
    poblarSelectorClientes();
}

function renderizarClientes(lista) {
    const cont = document.getElementById("grid-clientes");
    actualizarContador("count-clientes", lista.length);
    if (!lista.length) { cont.innerHTML = fichaVacia("No hay clientes registrados todavía."); return; }

    cont.innerHTML = lista.map(c => `
        <div class="ficha" style="--ficha-accent:var(--cliente)">
            <div class="ficha-cabecera">
                <div><p class="ficha-titulo">${escapar(c.empresa)}</p><p class="ficha-linea">${escapar(c.nombre)}</p></div>
                <span class="ficha-id">#${c.id}</span>
            </div>
            <p class="ficha-linea">Tel: <strong>${escapar(c.telefono)}</strong></p>
            <p class="ficha-linea">Proyectos: <strong>${(c.proyectos || []).length}</strong></p>
            <div class="ficha-acciones">
                <button onclick="cargarClienteEnFormulario(${c.id})">Editar</button>
                <button class="btn-peligro" onclick="eliminarCliente(${c.id})">Eliminar</button>
            </div>
        </div>
    `).join("");
}

function cargarClienteEnFormulario(id) {
    const c = cacheClientes.find(x => x.id === id);
    if (!c) return;
    document.getElementById("cli-nombre").value = c.nombre || "";
    document.getElementById("cli-empresa").value = c.empresa || "";
    document.getElementById("cli-telefono").value = c.telefono || "";
    iniciarEdicion("clientes", id, "form-titulo-clientes", "insignia-clientes", "panelform-clientes", "btn-cancelar-clientes");
}

function limpiarFormularioCliente() {
    ["cli-nombre", "cli-empresa", "cli-telefono"].forEach(id => document.getElementById(id).value = "");
}

async function guardarCliente() {
    ocultarFeedback("feedback-clientes");
    const payload = {
        nombre: document.getElementById("cli-nombre").value.trim(),
        empresa: document.getElementById("cli-empresa").value.trim(),
        telefono: document.getElementById("cli-telefono").value.trim()
    };
    const editando = registroEnEdicion && registroEnEdicion.tipo === "clientes";
    const url = editando ? `/clientes/${registroEnEdicion.id}` : "/clientes";

    try {
        const r = await apiFetch(url, { method: editando ? "PUT" : "POST", body: JSON.stringify(payload) });
        if (await manejarNoAutenticado(r)) return;
        const data = await r.json();

        if (!r.ok) {
            mostrarFeedback("feedback-clientes", "error", typeof data === "object" ? Object.values(data).join(" · ") : "No se pudo guardar.");
            sacudir("panelform-clientes");
            return;
        }

        mostrarFeedback("feedback-clientes", "exito", editando ? "Cliente actualizado." : "Cliente creado.");
        cancelarEdicion("clientes");
        cargarClientes();
    } catch (e) {
        mostrarFeedback("feedback-clientes", "error", "Error de conexión con el servidor.");
        sacudir("panelform-clientes");
    }
}

async function eliminarCliente(id) {
    if (!confirm(`¿Eliminar el cliente #${id}? Esto también afecta a sus proyectos.`)) return;
    try {
        const r = await apiFetch(`/clientes/${id}`, { method: "DELETE" });
        if (await manejarNoAutenticado(r)) return;
        if (r.ok) { cargarClientes(); if (tieneAccesoASeccion("proyectos")) cargarProyectos(); }
        else mostrarFeedback("feedback-clientes", "error", "No se pudo eliminar (verifica dependencias).");
    } catch (e) { mostrarFeedback("feedback-clientes", "error", "Error de conexión con el servidor."); }
}

// ==========================================
// EMPLEADOS
// ==========================================
async function cargarEmpleados() {
    try {
        const r = await apiFetch("/empleados");
        if (await manejarNoAutenticado(r)) return;
        cacheEmpleados = r.ok ? await r.json() : [];
    } catch (e) { cacheEmpleados = []; }
    renderizarEmpleados(cacheEmpleados);
    poblarSelectorEmpleadoPerfil();
    poblarListaEmpleadosProyecto();
}

function renderizarEmpleados(lista) {
    const cont = document.getElementById("grid-empleados");
    actualizarContador("count-empleados", lista.length);
    if (!lista.length) { cont.innerHTML = fichaVacia("No hay empleados registrados todavía."); return; }

    cont.innerHTML = lista.map(e => `
        <div class="ficha" style="--ficha-accent:var(--empleado)">
            <div class="ficha-cabecera">
                <div><p class="ficha-titulo">${escapar(e.nombres)} ${escapar(e.apellidos)}</p><p class="ficha-linea">${escapar(e.cargo)} · ${escapar(e.departamento)}</p></div>
                <span class="ficha-id">#${e.id}</span>
            </div>
            <p class="ficha-linea">Correo: <strong>${escapar(e.correo)}</strong></p>
            <p class="ficha-linea">Perfil vinculado: <strong>${e.perfilEmpleado ? "sí, #" + e.perfilEmpleado.id : "no"}</strong></p>
            <div class="ficha-acciones">
                <button onclick="cargarEmpleadoEnFormulario(${e.id})">Editar</button>
                <button class="btn-peligro" onclick="eliminarEmpleado(${e.id})">Eliminar</button>
            </div>
        </div>
    `).join("");
}

function cargarEmpleadoEnFormulario(id) {
    const e = cacheEmpleados.find(x => x.id === id);
    if (!e) return;
    document.getElementById("emp-cedula").value = e.cedula || "";
    document.getElementById("emp-nombres").value = e.nombres || "";
    document.getElementById("emp-apellidos").value = e.apellidos || "";
    document.getElementById("emp-correo").value = e.correo || "";
    document.getElementById("emp-cargo").value = e.cargo || "";
    document.getElementById("emp-departamento").value = e.departamento || "";
    document.getElementById("emp-salario").value = e.salario ?? "";
    iniciarEdicion("empleados", id, "form-titulo-empleados", "insignia-empleados", "panelform-empleados", "btn-cancelar-empleados");
}

function limpiarFormularioEmpleado() {
    ["emp-cedula", "emp-nombres", "emp-apellidos", "emp-correo", "emp-cargo", "emp-departamento", "emp-salario"].forEach(id => document.getElementById(id).value = "");
}

async function guardarEmpleado() {
    ocultarFeedback("feedback-empleados");
    const payload = {
        cedula: document.getElementById("emp-cedula").value.trim(),
        nombres: document.getElementById("emp-nombres").value.trim(),
        apellidos: document.getElementById("emp-apellidos").value.trim(),
        correo: document.getElementById("emp-correo").value.trim(),
        cargo: document.getElementById("emp-cargo").value.trim(),
        departamento: document.getElementById("emp-departamento").value.trim(),
        salario: parseFloat(document.getElementById("emp-salario").value) || 0
    };
    const editando = registroEnEdicion && registroEnEdicion.tipo === "empleados";
    const url = editando ? `/empleados/${registroEnEdicion.id}` : "/empleados";

    try {
        const r = await apiFetch(url, { method: editando ? "PUT" : "POST", body: JSON.stringify(payload) });
        if (await manejarNoAutenticado(r)) return;
        const data = await r.json();

        if (!r.ok) {
            mostrarFeedback("feedback-empleados", "error", typeof data === "object" ? Object.values(data).join(" · ") : "No se pudo guardar.");
            sacudir("panelform-empleados");
            return;
        }

        mostrarFeedback("feedback-empleados", "exito", editando ? "Empleado actualizado." : "Empleado creado.");
        cancelarEdicion("empleados");
        cargarEmpleados();
    } catch (e) {
        mostrarFeedback("feedback-empleados", "error", "Error de conexión con el servidor.");
        sacudir("panelform-empleados");
    }
}

async function eliminarEmpleado(id) {
    if (!confirm(`¿Eliminar el empleado #${id}? Esto también elimina su perfil.`)) return;
    try {
        const r = await apiFetch(`/empleados/${id}`, { method: "DELETE" });
        if (await manejarNoAutenticado(r)) return;
        if (r.ok) { cargarEmpleados(); if (tieneAccesoASeccion("perfiles")) cargarPerfiles(); if (tieneAccesoASeccion("proyectos")) cargarProyectos(); }
        else mostrarFeedback("feedback-empleados", "error", "No se pudo eliminar (verifica dependencias).");
    } catch (e) { mostrarFeedback("feedback-empleados", "error", "Error de conexión con el servidor."); }
}

// ==========================================
// PERFILES DE EMPLEADO
// ==========================================
let cachePerfiles = [];

async function cargarPerfiles() {
    try {
        const r = await apiFetch("/perfiles-empleados");
        if (await manejarNoAutenticado(r)) return;
        cachePerfiles = r.ok ? await r.json() : [];
    } catch (e) { cachePerfiles = []; }
    renderizarPerfiles(cachePerfiles);
}

function renderizarPerfiles(lista) {
    const cont = document.getElementById("grid-perfiles");
    actualizarContador("count-perfiles", lista.length);
    if (!lista.length) { cont.innerHTML = fichaVacia("No hay perfiles registrados todavía."); return; }

    cont.innerHTML = lista.map(p => `
        <div class="ficha" style="--ficha-accent:var(--perfil)">
            <div class="ficha-cabecera">
                <div><p class="ficha-titulo">${p.empleado ? escapar(p.empleado.nombres) + " " + escapar(p.empleado.apellidos) : "Sin empleado"}</p><p class="ficha-linea">${escapar(p.especialidadTecnica)}</p></div>
                <span class="ficha-id">#${p.id}</span>
            </div>
            <p class="ficha-linea">Modalidad: <strong>${escapar(p.modalidadTrabajo)}</strong></p>
            <p class="ficha-linea">Dirección: <strong>${escapar(p.direccion)}</strong></p>
            <p class="ficha-linea">Tel. personal: <strong>${escapar(p.telefonoPersonal)}</strong></p>
            <div class="ficha-acciones">
                <button onclick="cargarPerfilEnFormulario(${p.id})">Editar</button>
                <button class="btn-peligro" onclick="eliminarPerfil(${p.id})">Eliminar</button>
            </div>
        </div>
    `).join("");
}

function poblarSelectorEmpleadoPerfil() {
    const sel = document.getElementById("per-empleado");
    const valorActual = sel.value;
    sel.innerHTML = cacheEmpleados.map(e => `<option value="${e.id}">#${e.id} · ${escapar(e.nombres)} ${escapar(e.apellidos)}</option>`).join("");
    if (valorActual) sel.value = valorActual;
}

function cargarPerfilEnFormulario(id) {
    const p = cachePerfiles.find(x => x.id === id);
    if (!p) return;
    if (p.empleado) document.getElementById("per-empleado").value = p.empleado.id;
    document.getElementById("per-telefono").value = p.telefonoPersonal || "";
    document.getElementById("per-direccion").value = p.direccion || "";
    document.getElementById("per-fecha").value = p.fechaContratacion ? p.fechaContratacion.substring(0, 10) : "";
    document.getElementById("per-especialidad").value = p.especialidadTecnica || "";
    document.getElementById("per-certificaciones").value = p.certificaciones || "";
    document.getElementById("per-modalidad").value = p.modalidadTrabajo || "PRESENCIAL";
    iniciarEdicion("perfiles", id, "form-titulo-perfiles", "insignia-perfiles", "panelform-perfiles", "btn-cancelar-perfiles");
}

function limpiarFormularioPerfil() {
    ["per-telefono", "per-direccion", "per-fecha", "per-especialidad", "per-certificaciones"].forEach(id => document.getElementById(id).value = "");
    document.getElementById("per-modalidad").value = "PRESENCIAL";
}

async function guardarPerfil() {
    ocultarFeedback("feedback-perfiles");
    const empleadoId = parseInt(document.getElementById("per-empleado").value);
    const fecha = document.getElementById("per-fecha").value;

    if (!empleadoId) {
        mostrarFeedback("feedback-perfiles", "alerta", "Selecciona un empleado.");
        return;
    }

    const payload = {
        empleado: { id: empleadoId },
        telefonoPersonal: document.getElementById("per-telefono").value.trim(),
        direccion: document.getElementById("per-direccion").value.trim(),
        fechaContratacion: fecha ? new Date(fecha).toISOString() : null,
        especialidadTecnica: document.getElementById("per-especialidad").value.trim(),
        certificaciones: document.getElementById("per-certificaciones").value.trim(),
        modalidadTrabajo: document.getElementById("per-modalidad").value
    };
    const editando = registroEnEdicion && registroEnEdicion.tipo === "perfiles";
    const url = editando ? `/perfiles-empleados/${registroEnEdicion.id}` : "/perfiles-empleados";

    try {
        const r = await apiFetch(url, { method: editando ? "PUT" : "POST", body: JSON.stringify(payload) });
        if (await manejarNoAutenticado(r)) return;
        const data = await r.json();

        if (!r.ok) {
            mostrarFeedback("feedback-perfiles", "error", typeof data === "object" ? Object.values(data).join(" · ") : "No se pudo guardar.");
            sacudir("panelform-perfiles");
            return;
        }

        mostrarFeedback("feedback-perfiles", "exito", editando ? "Perfil actualizado." : "Perfil creado.");
        cancelarEdicion("perfiles");
        cargarPerfiles();
        cargarEmpleados();
    } catch (e) {
        mostrarFeedback("feedback-perfiles", "error", "Error de conexión con el servidor.");
        sacudir("panelform-perfiles");
    }
}

async function eliminarPerfil(id) {
    if (!confirm(`¿Eliminar el perfil #${id}?`)) return;
    try {
        const r = await apiFetch(`/perfiles-empleados/${id}`, { method: "DELETE" });
        if (await manejarNoAutenticado(r)) return;
        if (r.ok) { cargarPerfiles(); cargarEmpleados(); }
        else mostrarFeedback("feedback-perfiles", "error", "No se pudo eliminar.");
    } catch (e) { mostrarFeedback("feedback-perfiles", "error", "Error de conexión con el servidor."); }
}

// ==========================================
// PROYECTOS
// ==========================================
let cacheProyectos = [];

async function cargarProyectos() {
    try {
        const r = await apiFetch("/proyectos");
        if (await manejarNoAutenticado(r)) return;
        cacheProyectos = r.ok ? await r.json() : [];
    } catch (e) { cacheProyectos = []; }
    renderizarProyectos(cacheProyectos);
}

function renderizarProyectos(lista) {
    const cont = document.getElementById("grid-proyectos");
    actualizarContador("count-proyectos", lista.length);
    if (!lista.length) { cont.innerHTML = fichaVacia("No hay proyectos registrados todavía."); return; }

    const soloLectura = rolPrincipal() === "ROLE_CLIENTE";

    cont.innerHTML = lista.map(p => `
        <div class="ficha" style="--ficha-accent:var(--proyecto)">
            <div class="ficha-cabecera">
                <div><p class="ficha-titulo">${escapar(p.nombre)}</p><p class="ficha-linea">${escapar(p.estado)}</p></div>
                <span class="ficha-id">#${p.id}</span>
            </div>
            <p class="ficha-linea">${escapar(p.descripcion)}</p>
            <p class="ficha-linea">Cliente: <strong>${p.cliente ? "#" + p.cliente.id : "—"}</strong> · Inicio: <strong>${escapar(p.fechaInicio)}</strong></p>
            <p class="ficha-linea">Presupuesto: <strong>$${(p.presupuesto ?? 0).toLocaleString()}</strong></p>
            <p class="ficha-linea">Equipo: <strong>${(p.empleados || []).length} empleado(s)</strong></p>
            ${soloLectura ? "" : `
            <div class="ficha-acciones">
                <button onclick="cargarProyectoEnFormulario(${p.id})">Editar</button>
                <button class="btn-peligro" onclick="eliminarProyecto(${p.id})">Eliminar</button>
            </div>`}
        </div>
    `).join("");
}

async function poblarSelectorClientes() {
    const sel = document.getElementById("pro-cliente");
    const manual = document.getElementById("pro-cliente-manual");
    const aviso = document.getElementById("pro-cliente-aviso");

    if (cacheClientes.length === 0 && !tieneAccesoASeccion("clientes")) {
        try {
            const r = await apiFetch("/clientes");
            if (r.status === 403) {
                clientesAccesibles = false;
                sel.classList.add("hidden");
                manual.classList.remove("hidden");
                aviso.classList.remove("hidden");
                return;
            }
            if (r.ok) cacheClientes = await r.json();
        } catch (e) { /* se maneja abajo con lista vacía */ }
    }

    sel.classList.remove("hidden");
    manual.classList.add("hidden");
    aviso.classList.add("hidden");
    const valorActual = sel.value;
    sel.innerHTML = cacheClientes.map(c => `<option value="${c.id}">#${c.id} · ${escapar(c.empresa)}</option>`).join("");
    if (valorActual) sel.value = valorActual;
}

function obtenerClienteIdSeleccionado() {
    const sel = document.getElementById("pro-cliente");
    if (!sel.classList.contains("hidden")) return parseInt(sel.value) || null;
    return parseInt(document.getElementById("pro-cliente-manual").value) || null;
}

function poblarListaEmpleadosProyecto() {
    const cont = document.getElementById("pro-empleados-lista");
    if (!cacheEmpleados.length) { cont.innerHTML = `<p class="text-[11px] text-[var(--text-faint)]">No hay empleados disponibles todavía.</p>`; return; }
    cont.innerHTML = cacheEmpleados.map(e => `
        <label><input type="checkbox" value="${e.id}" class="chk-empleado-proyecto" /> #${e.id} · ${escapar(e.nombres)} ${escapar(e.apellidos)}</label>
    `).join("");
}

function cargarProyectoEnFormulario(id) {
    const p = cacheProyectos.find(x => x.id === id);
    if (!p) return;
    document.getElementById("pro-nombre").value = p.nombre || "";
    document.getElementById("pro-descripcion").value = p.descripcion || "";
    document.getElementById("pro-estado").value = p.estado || "PLANIFICACION";
    document.getElementById("pro-fecha").value = p.fechaInicio || "";
    document.getElementById("pro-presupuesto").value = p.presupuesto ?? "";

    if (p.cliente) {
        const sel = document.getElementById("pro-cliente");
        if (!sel.classList.contains("hidden")) sel.value = p.cliente.id;
        else document.getElementById("pro-cliente-manual").value = p.cliente.id;
    }

    const idsAsignados = new Set((p.empleados || []).map(e => e.id));
    document.querySelectorAll(".chk-empleado-proyecto").forEach(chk => { chk.checked = idsAsignados.has(parseInt(chk.value)); });

    iniciarEdicion("proyectos", id, "form-titulo-proyectos", "insignia-proyectos", "panelform-proyectos", "btn-cancelar-proyectos");
}

function limpiarFormularioProyecto() {
    ["pro-nombre", "pro-descripcion", "pro-fecha", "pro-presupuesto", "pro-cliente-manual"].forEach(id => document.getElementById(id).value = "");
    document.getElementById("pro-estado").value = "PLANIFICACION";
    document.querySelectorAll(".chk-empleado-proyecto").forEach(chk => chk.checked = false);
}

async function guardarProyecto() {
    ocultarFeedback("feedback-proyectos");
    const clienteId = obtenerClienteIdSeleccionado();

    if (!clienteId) {
        mostrarFeedback("feedback-proyectos", "alerta", "Indica el cliente del proyecto.");
        return;
    }

    const empleadosSeleccionados = Array.from(document.querySelectorAll(".chk-empleado-proyecto:checked")).map(chk => ({ id: parseInt(chk.value) }));

    const payload = {
        nombre: document.getElementById("pro-nombre").value.trim(),
        descripcion: document.getElementById("pro-descripcion").value.trim(),
        estado: document.getElementById("pro-estado").value,
        fechaInicio: document.getElementById("pro-fecha").value,
        presupuesto: parseFloat(document.getElementById("pro-presupuesto").value) || 0,
        cliente: { id: clienteId },
        empleados: empleadosSeleccionados
    };
    const editando = registroEnEdicion && registroEnEdicion.tipo === "proyectos";
    const url = editando ? `/proyectos/${registroEnEdicion.id}` : "/proyectos";

    try {
        const r = await apiFetch(url, { method: editando ? "PUT" : "POST", body: JSON.stringify(payload) });
        if (await manejarNoAutenticado(r)) return;
        const data = await r.json();

        if (!r.ok) {
            mostrarFeedback("feedback-proyectos", "error", typeof data === "object" ? Object.values(data).join(" · ") : "No se pudo guardar.");
            sacudir("panelform-proyectos");
            return;
        }

        mostrarFeedback("feedback-proyectos", "exito", editando ? "Proyecto actualizado." : "Proyecto creado.");
        cancelarEdicion("proyectos");
        cargarProyectos();
    } catch (e) {
        mostrarFeedback("feedback-proyectos", "error", "Error de conexión con el servidor.");
        sacudir("panelform-proyectos");
    }
}

async function eliminarProyecto(id) {
    if (!confirm(`¿Eliminar el proyecto #${id}?`)) return;
    try {
        const r = await apiFetch(`/proyectos/${id}`, { method: "DELETE" });
        if (await manejarNoAutenticado(r)) return;
        if (r.ok) cargarProyectos();
        else mostrarFeedback("feedback-proyectos", "error", "No se pudo eliminar.");
    } catch (e) { mostrarFeedback("feedback-proyectos", "error", "Error de conexión con el servidor."); }
}

async function descargarReportePdf() {
    try {
        const r = await apiFetch("/proyectos/reporte/pdf");
        if (!r.ok) { mostrarFeedback("feedback-proyectos", "error", "No se pudo generar el reporte."); return; }
        const blob = await r.blob();
        const url = window.URL.createObjectURL(blob);
        const a = document.createElement("a");
        a.href = url;
        a.download = "reporte_proyectos.pdf";
        document.body.appendChild(a);
        a.click();
        a.remove();
        window.URL.revokeObjectURL(url);
    } catch (e) {
        mostrarFeedback("feedback-proyectos", "error", "Error de conexión con el servidor.");
    }
}

// ==========================================
// UTIL
// ==========================================
function escapar(texto) {
    if (texto === null || texto === undefined) return "";
    const div = document.createElement("div");
    div.textContent = String(texto);
    return div.innerHTML;
}