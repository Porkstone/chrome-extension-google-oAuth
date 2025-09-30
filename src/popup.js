async function sendMessage(message) {
  return await chrome.runtime.sendMessage(message);
}

function show(id, visible) {
  const el = document.getElementById(id);
  if (!el) return;
  if (visible) el.classList.remove("hidden");
  else el.classList.add("hidden");
}

function setText(id, text) {
  const el = document.getElementById(id);
  if (el) el.textContent = text || "";
}

function setImg(id, src) {
  const el = document.getElementById(id);
  if (el) el.src = src || "";
}

async function updateUI() {
  const status = await sendMessage({ type: "auth/status" });
  if (status?.ok && status.signedIn) {
    const res = await sendMessage({ type: "auth/getProfile" });
    if (res?.ok) {
      setImg("avatar", res.profile.picture || "");
      setText("name", res.profile.name || "");
      setText("email", res.profile.email || "");
      show("signedOut", false);
      show("signedIn", true);
      return;
    }
  }
  show("signedIn", false);
  show("signedOut", true);
}

document.getElementById("signInBtn")?.addEventListener("click", async () => {
  const errEl = document.getElementById("error");
  if (errEl) errEl.classList.add("hidden");
  try {
    const res = await sendMessage({ type: "auth/signIn" });
    if (!res?.ok)
      throw new Error(res?.error || "Sign-in failed");
    await updateUI();
  } catch (err) {
    if (errEl) {
      errEl.textContent = String(err?.message || err);
      errEl.classList.remove("hidden");
    }
  }
});

document.getElementById("signOutBtn")?.addEventListener("click", async () => {
  const res = await sendMessage({ type: "auth/signOut" });
  if (!res?.ok) {
    const errEl = document.getElementById("errorIn");
    if (errEl) {
      errEl.textContent = String(res?.error || "Sign-out failed");
      errEl.classList.remove("hidden");
    }
  }
  await updateUI();
});

document.getElementById("refreshBtn")?.addEventListener("click", async () => {
  const errEl = document.getElementById("errorIn");
  if (errEl) errEl.classList.add("hidden");
  try {
    const res = await sendMessage({ type: "auth/getProfile" });
    if (!res?.ok)
      throw new Error(res?.error || "Refresh failed");
    setImg("avatar", res.profile.picture || "");
    setText("name", res.profile.name || "");
    setText("email", res.profile.email || "");
  } catch (err) {
    if (errEl) {
      errEl.textContent = String(err?.message || err);
      errEl.classList.remove("hidden");
    }
  }
});

updateUI().catch(() => {});



