<script>
  import { api } from "../lib/api.js";
  import Wordmark from "../components/Wordmark.svelte";
  import { app } from "../lib/state.svelte.js";
  import { t } from "../i18n/index.svelte.js";

  let password = $state("");
  let error = $state("");
  let busy = $state(false);

  async function submit(e) {
    e.preventDefault();
    busy = true;
    error = "";
    try {
      await api("/api/auth/login", { body: { password } });
      app.needLogin = false;
    } catch (err) {
      error = err.message;
    } finally {
      busy = false;
    }
  }
</script>

<div class="wrap">
  <form class="card" onsubmit={submit}>
    <img src="/icon.png" alt="" width="64" height="64" />
    <h1><Wordmark size={30} /></h1>
    <p class="muted small">{t("login.hint")}</p>
    <!-- svelte-ignore a11y_autofocus -->
    <input class="input" type="password" bind:value={password} placeholder={t("login.password")} aria-label={t("login.password")} autocomplete="current-password" autofocus />
    {#if error}<p class="danger-text small">{error}</p>{/if}
    <button class="btn" disabled={busy || !password}>{t("login.signIn")}</button>
  </form>
</div>

<style>
  .wrap { min-height: 100vh; display: flex; align-items: center; justify-content: center; padding: 20px; background: var(--surface-container); }
  .card { background: var(--surface-container-low); border-radius: var(--corner-extra-large); padding: 32px; width: min(360px, 100%); display: flex; flex-direction: column; gap: 12px; align-items: center; box-shadow: var(--shadow); }
  h1 { margin: 0; font-size: var(--text-title-1); }
  .card .btn, .card .input { width: 100%; }
</style>
