/* Sodotarp Finance — autenticação e espaços (auth.js)
 *
 * Login com Supabase Auth (e-mail/senha), com cadastro feito pela
 * própria pessoa na página login.html ("Criar acesso"). Nenhum usuário
 * é criado por aqui e nenhuma senha fica no código.
 *
 * O login SÓ vale quando o Supabase estiver configurado E AUTH_ENABLED
 * for true em config.js. Sem isso, o app funciona exatamente como antes,
 * sem login (modo local, só com os lançamentos deste aparelho).
 *
 * Espaços (modelo Individual / Casal / Família do Seiva original):
 *   - Pessoal: só a pessoa logada vê. workspace_id = uid do usuário.

 *     O vínculo é a tabela workspace_members: os dois entram no mesmo
 *     workspace_id — um cria o espaço e passa o código de convite, o
 *     outro entra com o código na página do Dashboard.

 * historico=true e só aparece para os membros do espaço Casal de

 */

const SUPABASE_CDN_AUTH =
  "https://cdn.jsdelivr.net/npm/@supabase/supabase-js@2/dist/umd/supabase.min.js";

const Auth = {
  _client: null,
  _session: null,
  _sessionLoaded: false,

  _cfg() {
    return typeof window !== "undefined" ? window.SEIVA_CONFIG || {} : {};
  },

  isConfigured() {
    const c = this._cfg();
    return Boolean(c.SUPABASE_URL && c.SUPABASE_ANON_KEY);
  },

  // O login só passa a valer com Supabase configurado E Auth ligado.
  isEnabled() {
    return this.isConfigured() && this._cfg().AUTH_ENABLED === true;
  },

  _go(url) {
    window.location.href = window.SodotarpOrigem?.destino(url) ?? url;
  },

  _loadClientScript() {
    return new Promise((resolve, reject) => {
      if (typeof window !== "undefined" && window.supabase) return resolve();
      const s = document.createElement("script");
      s.src = SUPABASE_CDN_AUTH;
      s.onload = resolve;
      s.onerror = () =>
        reject(new Error("Falha ao carregar a biblioteca do Supabase (CDN)"));
      document.head.appendChild(s);
      setTimeout(
        () => reject(new Error("Tempo esgotado ao carregar o Supabase")),
        10000,
      );
    });
  },

  async client() {
    if (this._client) return this._client;
    // Reaproveita o cliente do Store quando ele já existe.
    if (typeof Store !== "undefined" && Store.client) {
      this._client = Store.client;
      return this._client;
    }
    if (!this.isConfigured()) {
      throw new Error("Supabase não configurado (ver config.js).");
    }
    await this._loadClientScript();
    const c = this._cfg();
    this._client = window.supabase.createClient(
      c.SUPABASE_URL,
      c.SUPABASE_ANON_KEY,
    );
    return this._client;
  },

  async getSession() {
    if (this._sessionLoaded) return this._session;
    if (!this.isEnabled()) return null;
    const client = await this.client();
    const { data, error } = await client.auth.getSession();
    if (error) throw error;
    this._session = (data && data.session) || null;
    this._sessionLoaded = true;
    return this._session;
  },

  getUserId() {
    return this._session && this._session.user
      ? this._session.user.id
      : null;
  },

  getUserEmail() {
    return this._session && this._session.user
      ? this._session.user.email
      : null;
  },

  // Guarda das páginas do app. Retorna true quando redirecionou para o
  // login (quem chamou deve parar por aí). Retorna false quando pode
  // seguir (login desligado ou sessão válida).
  async requireSession() {
    if (!this.isEnabled()) return false;
    const segment = (location.pathname.split("/").pop() || "index.html").split("?")[0];
    const page = segment === "mei" ? "mei.html" : segment;
    const params = new URLSearchParams({next: page});
    if (page === "mei.html") {
      const month = new URLSearchParams(location.search).get("mes") || "";
      if (/^\d{4}-(0[1-9]|1[0-2])$/.test(month)) params.set("mei_mes", month);
    }
    let session = null;
    try {
      session = await this.getSession();
    } catch (e) {
      console.warn("Não foi possível verificar a sessão:", e);
      params.set("erro", "verificar");
      this._go(`login.html?${params}`);
      return true;
    }
    if (session) return false;
    this._go(`login.html?${params}`);
    return true;
  },

  async signIn(email, password) {
    const client = await this.client();
    const { data, error } = await client.auth.signInWithPassword({
      email,
      password,
    });
    if (error) throw error;
    this._session = data.session || null;
    this._sessionLoaded = true;
    return data.session;
  },

  async signUp(email, password, nome) {
    const client = await this.client();
    const { data, error } = await client.auth.signUp({
      email,
      password,
      options: { data: { nome: (nome || "").trim() || null } },
    });
    if (error) throw error;
    this._session = data.session || null;
    this._sessionLoaded = true;
    return data; // { user, session } — session pode ser null se a confirmação de e-mail estiver ligada
  },

  // Nome da pessoa logada: o informado no cadastro, ou a parte do e-mail
  // antes do @ (ex.: robsonbelusso -> Robsonbelusso).
  displayName() {
    const user = this._session && this._session.user;
    const metaNome = user && user.user_metadata && user.user_metadata.nome;
    if (metaNome) return String(metaNome).trim();
    try {
      const saved = localStorage.getItem("seiva-casal-nome");
      if (saved) return saved;
    } catch { /* ignora */ }
    const email = user && user.email ? user.email : "";
    const local = email.split("@")[0] || "Você";
    return local.charAt(0).toUpperCase() + local.slice(1);
  },

  // Salva o nome da pessoa (cadastro + linhas de membro do casal).
  async saveDisplayName(nome) {
    const clean = String(nome || "").trim();
    if (!clean) return;
    try { localStorage.setItem("seiva-casal-nome", clean); } catch { /* ignora */ }
    try {
      const client = await this.client();
      await client.auth.updateUser({ data: { nome: clean } });
      const session = await this.getSession();
      if (session && session.user) {
        await client.from("workspace_members").update({ nome: clean }).eq("user_id", session.user.id);
        if (this._session && this._session.user) {
          this._session.user.user_metadata = { ...(this._session.user.user_metadata || {}), nome: clean };
        }
      }
    } catch (e) { console.warn("Não foi possível salvar o nome no servidor:", e); }
  },

  // Nome já salvo na linha de membro do casal (ex.: backfill ou cadastro).
  async ownMemberName() {
    try {
      const session = await this.getSession();
      const uid = session && session.user ? session.user.id : null;
      if (!uid) return null;
      const client = await this.client();
      const { data, error } = await client
        .from("workspace_members")
        .select("nome")
        .eq("user_id", uid)
        .limit(1);
      if (error) throw error;
      const nome = data && data.length ? String(data[0].nome || "").trim() : "";
      if (nome) {
        try { localStorage.setItem("seiva-casal-nome", nome); } catch { /* ignora */ }
        return nome;
      }
      return null;
    } catch (e) {
      console.warn("Não foi possível carregar o nome do membro:", e);
      return null;
    }
  },

  // Nomes dos membros de um espaço Casal (para o cabeçalho dinâmico).
  async casalMemberNames(workspaceId) {
    if (!workspaceId || String(workspaceId).startsWith("local-")) return [];
    try {
      const client = await this.client();
      const { data, error } = await client
        .from("workspace_members")
        .select("nome")
        .eq("workspace_id", workspaceId);
      if (error) throw error;
      const names = [...new Set((data || []).map((m) => (m.nome || "").trim()).filter(Boolean))];
      return names.sort((a, b) => a.localeCompare(b, "pt-BR"));
    } catch (e) {
      console.warn("Não foi possível carregar os nomes do casal:", e);
      return [];
    }
  },

  async signOut() {
    try {
      const client = await this.client();
      await client.auth.signOut();
    } catch (e) {
      console.warn("Falha ao sair:", e);
    }
    this._session = null;
    this._sessionLoaded = false;
    this._go("login.html");
  },

  // Mostra o botão "Sair" só quando o login está ligado e há sessão.
  updateLogoutButton() {
    const btn = document.getElementById("btn-sair");
    if (!btn) return;
    const show = this.isEnabled() && !!this._session;
    btn.hidden = !show;
    if (show && !btn.dataset.wired) {
      btn.dataset.wired = "1";
      btn.addEventListener("click", () => this.signOut());
    }
  },

  /* ---------- Espaços ---------- */

  // Retorna [{tipo:'pessoal', workspaceId, nome}, {tipo:'casal', workspaceId|null, nome, codigo}]
  // Em modo local (login desligado), os ids são 'local-pessoal'/'local-casal'.
  async loadSpaces({strict=false,includeInvite=true}={}) {
    if (!this.isEnabled()) {
      return [
        { tipo: "pessoal", workspaceId: "local-pessoal", nome: "Pessoal", codigo: null },
        { tipo: "casal", workspaceId: "local-casal", nome: "Casal", codigo: null },
      ];
    }
    const session = await this.getSession();
    const uid = session && session.user ? session.user.id : null;
    if (!uid) return null;
    const pessoal = { tipo: "pessoal", workspaceId: uid, nome: "Pessoal", codigo: null };
    let casal = { tipo: "casal", workspaceId: null, nome: "Casal", codigo: null };
    try {
      const client = await this.client();
      const { data: mem, error: memErr } = await client
        .from("workspace_members")
        .select("workspace_id")
        .eq("user_id", uid);
      if (memErr) throw memErr;
      if (mem && mem.length) {
        const ids = mem.map((m) => m.workspace_id);
        const { data: ws, error: wsErr } = await client
          .from("workspaces")
          .select(includeInvite?"id,nome,codigo_convite":"id,nome")
          .in("id", ids)
          .eq("tipo", "casal")
          .limit(1);
        if (wsErr) throw wsErr;
        if (ws && ws.length) {
          casal = {
            tipo: "casal",
            workspaceId: ws[0].id,
            nome: ws[0].nome || "Casal",
            codigo: ws[0].codigo_convite || null,
          };
        }
      }
    } catch (e) {
      if(strict)throw e;
      console.warn("Não foi possível carregar os espaços do casal:", e);
    }
    return [pessoal, casal];
  },

  async checkCasalSetup({showInvite=false,expectedWorkspace=null}={}) {
    const uid=this.getUserId();
    if(!uid||!this.isEnabled())throw new Error("Sessão indisponível");
    const spaces=await this.loadSpaces({strict:true,includeInvite:false});
    if(!Array.isArray(spaces)||!spaces.some(s=>s.tipo==="pessoal"&&s.workspaceId===uid))throw new Error("Sessão indisponível");
    const workspace=spaces.find(s=>s.tipo==="casal")?.workspaceId;
    if(!workspace)return {status:expectedWorkspace?"disconnected":"unlinked",spaces};
    if(expectedWorkspace&&workspace!==expectedWorkspace)throw new Error("Vínculo indisponível");
    if(String(workspace).startsWith("local-"))throw new Error("Vínculo indisponível");
    const client=await this.client();
    let members,invite;
    if(showInvite){
      // Uma única leitura: não usa um código em cache nem mostra o código
      // depois que a outra pessoa já entrou no espaço.
      const {data,error}=await client.from("workspaces").select("id,codigo_convite,workspace_members(user_id,papel)").eq("id",workspace).maybeSingle();
      if(error||data?.id!==workspace)throw new Error("Convite indisponível");
      members=data.workspace_members;
      invite=data.codigo_convite;
    }else{
      const {data,error}=await client.from("workspace_members").select("user_id,papel").eq("workspace_id",workspace);
      if(error)throw new Error("Vínculo indisponível");
      members=data;
    }
    if(!Array.isArray(members)||!members.every(m=>typeof m?.user_id==="string"&&m.user_id))throw new Error("Vínculo indisponível");
    const distinct=new Map(members.map(m=>[m.user_id,m.papel]));
    if(!distinct.has(uid)||distinct.size<1||distinct.size>2)throw new Error("Vínculo indisponível");
    const status=distinct.size===2?"linked":distinct.get(uid)==="admin"?"pending":"disconnected";
    return {status,spaces,invite:status==="pending"&&typeof invite==="string"&&invite?invite:null};
  },

  _codigoConvite() {
    const chars = "ABCDEFGHJKMNPQRSTUVWXYZ23456789";
    let out = "";
    const rnd = new Uint32Array(6);
    if (typeof crypto !== "undefined" && crypto.getRandomValues) {
      crypto.getRandomValues(rnd);
      for (let i = 0; i < 6; i++) out += chars[rnd[i] % chars.length];
    } else {
      for (let i = 0; i < 6; i++)
        out += chars[Math.floor(Math.random() * chars.length)];
    }
    return out;
  },

  async createCasalWorkspace(nome) {
    const session = await this.getSession();
    const uid = session && session.user ? session.user.id : null;
    if (!uid) throw new Error("Faça login para criar o espaço Casal.");
    const client = await this.client();
    const codigo = this._codigoConvite();
    const { data: ws, error } = await client
      .from("workspaces")
      .insert({
        nome: (nome || "Casal").trim() || "Casal",
        tipo: "casal",
        codigo_convite: codigo,
        created_by: uid,
      })
      .select("id,nome,codigo_convite")
      .single();
    if (error) throw error;
    const { error: memErr } = await client.from("workspace_members").insert({
      workspace_id: ws.id,
      user_id: uid,
      papel: "admin",
      nome: this.displayName(),
    });
    if (memErr) throw memErr;
    return ws;
  },

  async joinCasalWorkspace(codigo) {
    const session = await this.getSession();
    const uid = session && session.user ? session.user.id : null;
    if (!uid) throw new Error("Faça login para entrar no espaço Casal.");
    const code = String(codigo || "").trim().toUpperCase();
    if (!code) throw new Error("Informe o código de convite.");
    const client = await this.client();
    const { data: rows, error } = await client.rpc("join_casal_by_code", {
      p_codigo: code,
      p_nome: this.displayName(),
    });
    if (error) throw error;
    const ws = rows?.[0];
    if (!ws) throw new Error("Código de convite não encontrado.");
    return ws;
  },

  /* ---------- Página de login ---------- */

  _nextPage() {
    try {
      const params = new URLSearchParams(location.search);
      const next = params.get("next") || "";
      const allowed = ["index.html", "lancamentos.html", "lancar.html", "relatorio.html", "metas.html", "despesas-fixas.html", "cartoes.html", "contas.html", "ajuda.html", "mei.html"];
      if (next === "mei.html") {
        const month = params.get("mei_mes") || "";
        if (/^\d{4}-(0[1-9]|1[0-2])$/.test(month)) return `mei.html?mes=${month}`;
      }
      if (allowed.includes(next)) return next;
    } catch (e) { /* ignora */ }
    return "index.html";
  },

  async initPasswordReset(hash, setMsg) {
    const tabs = document.querySelector("#login-forms .tabs");
    if (tabs) tabs.hidden = true;
    document.getElementById("form-entrar").hidden = true;
    const form = document.getElementById("form-nova-senha");
    const recoveryToken = hash.get("type") === "recovery" && hash.get("access_token");
    const invalid = () => {
      setMsg("Link de recuperação inválido ou expirado. Volte ao login e solicite um novo link.", true);
      const back = document.createElement("a");
      back.href = "login";
      back.textContent = "Voltar ao login";
      form.after(back);
    };

    if (!recoveryToken) {
      invalid();
      return;
    }

    try {
      const client = await this.client();
      const { data, error } = await client.auth.getSession();
      if (error || data.session?.access_token !== recoveryToken) {
        invalid();
        return;
      }
      history.replaceState(null, "", location.pathname + location.search);
      form.hidden = false;
      form.addEventListener("submit", async (event) => {
        event.preventDefault();
        const password = document.getElementById("nova-senha").value;
        if (password !== document.getElementById("confirmar-nova-senha").value) {
          setMsg("As senhas não coincidem.", true);
          return;
        }
        const button = form.querySelector('[type="submit"]');
        button.disabled = true;
        try {
          const result = await client.auth.updateUser({ password });
          if (result.error) throw result.error;
          form.reset();
          this._go("index.html");
        } catch (err) {
          setMsg(err.code === "same_password" ? "Escolha uma senha diferente da anterior." : "Não foi possível salvar a senha. Solicite um novo link e tente novamente.", true);
          button.disabled = false;
        }
      });
    } catch {
      invalid();
    }
  },

  initLoginPage() {
    const off = document.getElementById("login-off");
    const forms = document.getElementById("login-forms");
    const msg = document.getElementById("login-msg");
    const setMsg = (txt, isErr) => {
      if (!msg) return;
      msg.textContent = txt || "";
      msg.classList.toggle("error", !!isErr);
    };

    if (!this.isEnabled()) {
      // Login ainda não ativado: não quebra nada, só avisa e mostra o
      // caminho de volta ao app (que segue funcionando sem login).
      if (off) off.hidden = false;
      if (forms) forms.hidden = true;
      return;
    }

    forms.querySelectorAll('input[type="password"]').forEach((input) => {
      const wrapper = document.createElement("div");
      wrapper.className = "password-field";
      input.before(wrapper);
      wrapper.append(input);

      const toggle = document.createElement("button");
      toggle.type = "button";
      toggle.className = "password-toggle";
      toggle.setAttribute("aria-controls", input.id);
      toggle.setAttribute("aria-pressed", "false");
      toggle.setAttribute("aria-label", "Mostrar senha");
      toggle.innerHTML = '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M2 12s3.5-6 10-6 10 6 10 6-3.5 6-10 6-10-6-10-6Z"/><circle cx="12" cy="12" r="2.5"/><path class="eye-slash" d="m3 3 18 18"/></svg>';
      toggle.addEventListener("click", () => {
        const visible = input.type === "password";
        input.type = visible ? "text" : "password";
        toggle.setAttribute("aria-pressed", String(visible));
        toggle.setAttribute("aria-label", visible ? "Esconder senha" : "Mostrar senha");
      });
      wrapper.append(toggle);
    });

    const callback = new URLSearchParams(location.search);
    const hash = new URLSearchParams(location.hash.slice(1));
    if (callback.has("recuperacao") || hash.get("type") === "recovery") {
      this.initPasswordReset(hash, setMsg);
      return;
    }

    const formRecuperar = document.getElementById("form-recuperar");
    const recoveryEmail = document.getElementById("recuperar-email");

    // Já logado? Vai direto para o app.
    this.getSession()
      .then((session) => {
        if (session) this._go(this._nextPage());
      })
      .catch((e) => console.warn("Sessão indisponível:", e));

    try {
      const params = new URLSearchParams(location.search);
      if (params.get("erro") === "verificar") {
        setMsg("Não foi possível verificar sua sessão. Entre novamente.", true);
      }
    } catch (e) { /* ignora */ }

    const tabEntrar = document.getElementById("tab-entrar");
    const tabCriar = document.getElementById("tab-criar");
    const formEntrar = document.getElementById("form-entrar");
    const formCriar = document.getElementById("form-criar");
    const showTab = (qual) => {
      const entrar = qual === "entrar";
      if (tabEntrar) tabEntrar.classList.toggle("active", entrar);
      if (tabCriar) tabCriar.classList.toggle("active", !entrar);
      if (formEntrar) formEntrar.hidden = !entrar;
      if (formCriar) formCriar.hidden = qual !== "criar";
      if (formRecuperar) formRecuperar.hidden = qual !== "recuperar";
      setMsg("");
    };
    if (tabEntrar) tabEntrar.addEventListener("click", () => showTab("entrar"));
    if (tabCriar) tabCriar.addEventListener("click", () => showTab("criar"));

    document.getElementById("esqueci-senha")?.addEventListener("click", () => {
      showTab("recuperar");
      recoveryEmail.value = document.getElementById("login-email").value;
      recoveryEmail.focus();
    });
    document.getElementById("voltar-login")?.addEventListener("click", () => showTab("entrar"));
    formRecuperar?.addEventListener("submit", async (event) => {
      event.preventDefault();
      const button = formRecuperar.querySelector('[type="submit"]');
      button.disabled = true;
      setMsg("Solicitando link…");
      try {
        const client = await this.client();
        const { error } = await client.auth.resetPasswordForEmail(recoveryEmail.value.trim(), {
          redirectTo: "https://finance.sodotarp.com.br/login?recuperacao=1",
        });
        if (error && ![400, 404].includes(error.status)) throw error;
        setMsg("Se houver uma conta com esse e-mail, você receberá um link para redefinir a senha.");
      } catch {
        setMsg("Não foi possível solicitar o link agora. Tente novamente em alguns minutos.", true);
      } finally {
        button.disabled = false;
      }
    });

    if (formEntrar) {
      formEntrar.addEventListener("submit", async (e) => {
        e.preventDefault();
        setMsg("Entrando…");
        const email = document.getElementById("login-email").value.trim();
        const password = document.getElementById("login-senha").value;
        try {
          await this.signIn(email, password);
          setMsg("Login feito! Abrindo o app…");
          this._go(this._nextPage());
        } catch (err) {
          setMsg(err.code === "email_not_confirmed" || err.message === "Email not confirmed"
            ? "Seu e-mail ainda não foi confirmado. Abra o link enviado ao seu e-mail e confira também a pasta de spam."
            : "Não foi possível entrar: " + (err.message || "verifique e-mail e senha."), true);
        }
      });
    }

    document.getElementById("reenviar-confirmacao")?.addEventListener("click", async (event) => {
      const button = event.currentTarget;
      const field = document.getElementById("login-email");
      if (!field.reportValidity()) return;
      button.disabled = true;
      setMsg("Solicitando novo link de confirmação…");
      try {
        const client = await this.client();
        const { error } = await client.auth.resend({ type: "signup", email: field.value.trim() });
        if (error) throw error;
        setMsg("Se o cadastro estiver pendente, procure o novo link na caixa de entrada ou no spam.");
      } catch {
        setMsg("Não foi possível reenviar a confirmação agora. Aguarde alguns minutos e tente novamente.", true);
      } finally {
        button.disabled = false;
      }
    });

    if (formCriar) {
      formCriar.addEventListener("submit", async (e) => {
        e.preventDefault();
        setMsg("Criando seu acesso…");
        const email = document.getElementById("criar-email").value.trim();
        const nome = document.getElementById("criar-nome")?.value.trim() || "";
        const password = document.getElementById("criar-senha").value;
        const password2 = document.getElementById("criar-senha2").value;
        if (password !== password2) {
          setMsg("As senhas não coincidem.", true);
          return;
        }
        if (password.length < 6) {
          setMsg("A senha precisa ter pelo menos 6 caracteres.", true);
          return;
        }
        try {
          const data = await this.signUp(email, password, nome);
          if (data && data.session) {
            setMsg("Acesso criado! Abrindo o app…");
            this._go(this._nextPage());
          } else {
            showTab("entrar");
            document.getElementById("login-email").value = email;
            setMsg("Cadastro enviado. Procure o link de confirmação na caixa de entrada ou no spam. Depois de confirmar, volte aqui para entrar.");
          }
        } catch (err) {
          setMsg("Não foi possível criar o acesso: " + (err.message || "tente outro e-mail."), true);
        }
      });
    }
  },
};

if (typeof document !== "undefined") {
  document.addEventListener("DOMContentLoaded", () => {
    if (document.body && document.body.dataset.page === "login") {
      try {
        Auth.initLoginPage();
      } catch (e) {
        console.error("Falha ao iniciar a página de login:", e);
      }
    }
  });
}
