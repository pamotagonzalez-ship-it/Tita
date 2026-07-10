/* Authentification locale + gestion des comptes (admin / user).
   Les mots de passe ne sont jamais stockés en clair : PBKDF2 (Web Crypto) + sel aléatoire par compte. */
(function (global) {
  const USERS_KEY = "auth:users";
  const SESSION_KEY = "titanature_session"; // sessionStorage : ré-authentification à chaque lancement de l'app

  function bufToHex(buf) {
    return Array.from(new Uint8Array(buf))
      .map((b) => b.toString(16).padStart(2, "0"))
      .join("");
  }
  function hexToBuf(hex) {
    const bytes = new Uint8Array(hex.length / 2);
    for (let i = 0; i < hex.length; i += 2) bytes[i / 2] = parseInt(hex.substr(i, 2), 16);
    return bytes.buffer;
  }
  function randomSaltHex() {
    const arr = new Uint8Array(16);
    crypto.getRandomValues(arr);
    return bufToHex(arr.buffer);
  }

  async function derive(password, saltHex) {
    const enc = new TextEncoder();
    const keyMaterial = await crypto.subtle.importKey("raw", enc.encode(password), "PBKDF2", false, ["deriveBits"]);
    const bits = await crypto.subtle.deriveBits(
      { name: "PBKDF2", salt: hexToBuf(saltHex), iterations: 100000, hash: "SHA-256" },
      keyMaterial,
      256
    );
    return bufToHex(bits);
  }

  async function loadUsers() {
    const r = await global.localDB.get(USERS_KEY);
    return (r && r.value) || [];
  }
  async function saveUsers(users) {
    await global.localDB.set(USERS_KEY, users);
  }

  async function ensureDefaultAdmin() {
    const users = await loadUsers();
    if (users.length === 0) {
      const salt = randomSaltHex();
      const hash = await derive("admin123", salt);
      users.push({
        id: "u_" + Date.now(),
        username: "admin",
        displayName: "Administrateur",
        role: "admin",
        salt,
        hash,
        mustChangePassword: true,
        createdAt: Date.now(),
      });
      await saveUsers(users);
    }
    return users;
  }

  async function login(username, password) {
    const users = await loadUsers();
    const u = users.find((x) => x.username.toLowerCase() === String(username).trim().toLowerCase());
    if (!u) return { ok: false, error: "Identifiant inconnu." };
    const hash = await derive(password, u.salt);
    if (hash !== u.hash) return { ok: false, error: "Mot de passe incorrect." };
    const session = { id: u.id, username: u.username, displayName: u.displayName, role: u.role, mustChangePassword: !!u.mustChangePassword };
    sessionStorage.setItem(SESSION_KEY, JSON.stringify(session));
    return { ok: true, user: session };
  }

  function logout() {
    sessionStorage.removeItem(SESSION_KEY);
  }

  function currentUser() {
    try {
      const raw = sessionStorage.getItem(SESSION_KEY);
      return raw ? JSON.parse(raw) : null;
    } catch (e) {
      return null;
    }
  }

  function isAdmin() {
    const u = currentUser();
    return !!u && u.role === "admin";
  }

  async function listUsers() {
    const users = await loadUsers();
    return users.map((u) => ({ id: u.id, username: u.username, displayName: u.displayName, role: u.role, createdAt: u.createdAt }));
  }

  async function createUser({ username, password, displayName, role }) {
    username = String(username || "").trim();
    if (!username) throw new Error("Identifiant requis.");
    if (!password || password.length < 4) throw new Error("Mot de passe trop court (4 caractères minimum).");
    const users = await loadUsers();
    if (users.some((u) => u.username.toLowerCase() === username.toLowerCase())) {
      throw new Error("Cet identifiant existe déjà.");
    }
    const salt = randomSaltHex();
    const hash = await derive(password, salt);
    users.push({
      id: "u_" + Date.now() + "_" + Math.floor(Math.random() * 10000),
      username,
      displayName: displayName || username,
      role: role === "admin" ? "admin" : "user",
      salt,
      hash,
      mustChangePassword: false,
      createdAt: Date.now(),
    });
    await saveUsers(users);
  }

  async function deleteUser(id) {
    let users = await loadUsers();
    const target = users.find((u) => u.id === id);
    if (!target) return;
    if (target.role === "admin" && users.filter((u) => u.role === "admin").length <= 1) {
      throw new Error("Impossible de supprimer le dernier compte administrateur.");
    }
    users = users.filter((u) => u.id !== id);
    await saveUsers(users);
  }

  async function resetPassword(id, newPassword) {
    if (!newPassword || newPassword.length < 4) throw new Error("Mot de passe trop court (4 caractères minimum).");
    const users = await loadUsers();
    const u = users.find((x) => x.id === id);
    if (!u) throw new Error("Compte introuvable.");
    u.salt = randomSaltHex();
    u.hash = await derive(newPassword, u.salt);
    u.mustChangePassword = false;
    await saveUsers(users);
  }

  async function changeOwnPassword(oldPassword, newPassword) {
    const session = currentUser();
    if (!session) throw new Error("Non connecté.");
    if (!newPassword || newPassword.length < 4) throw new Error("Mot de passe trop court (4 caractères minimum).");
    const users = await loadUsers();
    const u = users.find((x) => x.id === session.id);
    if (!u) throw new Error("Compte introuvable.");
    const hash = await derive(oldPassword, u.salt);
    if (hash !== u.hash) throw new Error("Mot de passe actuel incorrect.");
    u.salt = randomSaltHex();
    u.hash = await derive(newPassword, u.salt);
    u.mustChangePassword = false;
    await saveUsers(users);
    session.mustChangePassword = false;
    sessionStorage.setItem(SESSION_KEY, JSON.stringify(session));
  }

  global.Auth = {
    ensureDefaultAdmin,
    login,
    logout,
    currentUser,
    isAdmin,
    listUsers,
    createUser,
    deleteUser,
    resetPassword,
    changeOwnPassword,
  };
})(window);
