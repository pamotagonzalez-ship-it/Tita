/* Écran de connexion, chip utilisateur, gating des rôles et gestion des comptes (onglet admin). */
(function () {
  const $ = (sel) => document.querySelector(sel);

  const loginScreen = $("#loginScreen");
  const appRoot = $("#appRoot");
  const pwdModal = $("#pwdModal");

  function applyRoleGating() {
    const admin = window.Auth.isAdmin();
    document.querySelectorAll(".admin-only").forEach((el) => el.classList.toggle("hidden", !admin));
    document.querySelectorAll(".admin-hide-only").forEach((el) => el.classList.toggle("hidden", admin));
  }

  function updateUserChip() {
    const u = window.Auth.currentUser();
    if (!u) return;
    $("#userChipName").textContent = u.displayName || u.username;
    const roleEl = $("#userChipRole");
    roleEl.textContent = u.role === "admin" ? "admin" : "user";
    roleEl.classList.toggle("admin", u.role === "admin");
  }

  function revealApp() {
    loginScreen.classList.add("hidden");
    appRoot.classList.remove("hidden");
    updateUserChip();
    applyRoleGating();
    if (window.TitanApp && typeof window.TitanApp.init === "function") {
      window.TitanApp.init();
    }
  }

  function showLogin() {
    appRoot.classList.add("hidden");
    loginScreen.classList.remove("hidden");
    $("#loginPassword").value = "";
    $("#loginError").textContent = "";
    setTimeout(() => $("#loginUsername").focus(), 50);
  }

  async function doLogin() {
    const username = $("#loginUsername").value;
    const password = $("#loginPassword").value;
    $("#loginError").textContent = "";
    const res = await window.Auth.login(username, password);
    if (!res.ok) {
      $("#loginError").textContent = res.error;
      return;
    }
    if (res.user.mustChangePassword) {
      openPwdModal(true);
    } else {
      revealApp();
    }
  }

  $("#btnLogin").addEventListener("click", doLogin);
  $("#loginUsername").addEventListener("keydown", (e) => { if (e.key === "Enter") $("#loginPassword").focus(); });
  $("#loginPassword").addEventListener("keydown", (e) => { if (e.key === "Enter") doLogin(); });

  // ---------- Modale mot de passe ----------
  let pwdModalForced = false;

  function openPwdModal(forced) {
    pwdModalForced = forced;
    $("#pwdNew").value = "";
    $("#pwdNew2").value = "";
    $("#pwdModalError").textContent = "";
    $("#pwdModalTitle").textContent = forced ? "Nouveau mot de passe requis" : "Changer mon mot de passe";
    $("#pwdModalHint").textContent = forced
      ? "Pour la sécurité du compte, choisissez un nouveau mot de passe avant de continuer."
      : "Choisissez un nouveau mot de passe pour votre compte.";
    $("#btnPwdCancel").classList.toggle("hidden", forced);
    pwdModal.classList.add("open");
    setTimeout(() => $("#pwdNew").focus(), 50);
  }
  function closePwdModal() {
    pwdModal.classList.remove("open");
  }

  $("#btnChangePwd").addEventListener("click", () => openPwdModal(false));
  $("#btnPwdCancel").addEventListener("click", closePwdModal);

  $("#btnPwdSave").addEventListener("click", async () => {
    const p1 = $("#pwdNew").value;
    const p2 = $("#pwdNew2").value;
    if (p1.length < 4) { $("#pwdModalError").textContent = "Mot de passe trop court (4 caractères minimum)."; return; }
    if (p1 !== p2) { $("#pwdModalError").textContent = "Les deux mots de passe ne correspondent pas."; return; }
    try {
      const u = window.Auth.currentUser();
      await window.Auth.resetPassword(u.id, p1);
      closePwdModal();
      if (pwdModalForced) revealApp();
      if (window.toast) window.toast("Mot de passe mis à jour");
    } catch (e) {
      $("#pwdModalError").textContent = e.message;
    }
  });

  // ---------- Déconnexion ----------
  $("#btnLogout").addEventListener("click", () => {
    window.Auth.logout();
    location.reload();
  });

  // ---------- Onglet Comptes (admin) ----------
  async function renderUsersTable() {
    const users = await window.Auth.listUsers();
    const me = window.Auth.currentUser();
    if (users.length === 0) {
      $("#usersTableZone").innerHTML = `<div class="empty-state">Aucun compte.</div>`;
      return;
    }
    const rows = users
      .slice()
      .sort((a, b) => a.username.localeCompare(b.username))
      .map((u) => `
      <tr>
        <td>${escapeHTMLLocal(u.username)}${u.id === me.id ? " <span style='color:var(--muted);font-size:11px;'>(vous)</span>" : ""}</td>
        <td>${escapeHTMLLocal(u.displayName)}</td>
        <td><span class="badge ${u.role === "admin" ? "warn" : "ok"}">${u.role === "admin" ? "Administrateur" : "Utilisateur"}</span></td>
        <td class="row-actions">
          <button class="btn small ghost" data-reset="${u.id}">Réinitialiser mot de passe</button>
          <button class="btn small red" data-del="${u.id}" ${u.id === me.id ? "disabled" : ""}>Supprimer</button>
        </td>
      </tr>`)
      .join("");
    $("#usersTableZone").innerHTML = `
      <table>
        <thead><tr><th>Identifiant</th><th>Nom</th><th>Rôle</th><th></th></tr></thead>
        <tbody>${rows}</tbody>
      </table>`;

    document.querySelectorAll("[data-reset]").forEach((b) => {
      b.addEventListener("click", async () => {
        const pwd = prompt("Nouveau mot de passe pour ce compte (4 caractères minimum) :");
        if (!pwd) return;
        try {
          await window.Auth.resetPassword(b.dataset.reset, pwd);
          if (window.toast) window.toast("Mot de passe réinitialisé");
        } catch (e) {
          alert(e.message);
        }
      });
    });
    document.querySelectorAll("[data-del]").forEach((b) => {
      b.addEventListener("click", async () => {
        if (!confirm("Supprimer définitivement ce compte ?")) return;
        try {
          await window.Auth.deleteUser(b.dataset.del);
          renderUsersTable();
          if (window.toast) window.toast("Compte supprimé");
        } catch (e) {
          alert(e.message);
        }
      });
    });
  }

  $("#btnCreateUser").addEventListener("click", async () => {
    try {
      await window.Auth.createUser({
        username: $("#nu_username").value,
        password: $("#nu_password").value,
        displayName: $("#nu_display").value,
        role: $("#nu_role").value,
      });
      $("#nu_username").value = "";
      $("#nu_display").value = "";
      $("#nu_password").value = "";
      renderUsersTable();
      if (window.toast) window.toast("Compte créé");
    } catch (e) {
      alert(e.message);
    }
  });

  function escapeHTMLLocal(s) {
    return String(s || "").replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[c]));
  }

  window.AppAuthUI = { applyRoleGating, renderUsersTable };

  // ---------- Démarrage ----------
  (async function boot() {
    await window.Auth.ensureDefaultAdmin();
    const session = window.Auth.currentUser();
    if (session) {
      revealApp();
    } else {
      showLogin();
    }
  })();
})();
