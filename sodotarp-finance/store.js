/* Sodotarp Finance — camada de dados (store.js)
 *
 * Uma única interface para os lançamentos novos, metas, despesas fixas
 * e cartões, com dois modos:
 *
 *   1. SEM Supabase configurado (padrão): tudo fica no localStorage
 *      deste navegador. Espaço Casal usa a chave SEIVA_CASAL_NOVOS;
 *      espaço Pessoal usa chave própria. A base histórica de 259
 *      lançamentos NÃO passa mais por data.js: ela vive na tabela
 *      `lancamentos` do Supabase, com historico=true, e é carregada
 *      aqui junto com os lançamentos novos (só quem é membro do
 *      espaço Casal de Robson+Yanca a vê, via RLS).
 *   2. COM Supabase configurado (config.js com URL + anon key): os dados
 *      vivem nas tabelas `lancamentos`, `metas`, `despesas_fixas` e
 *      `cartoes` do projeto Supabase, filtrados por workspace_id. O
 *      localStorage passa a ser só um cache/offline. Se a rede falhar ou
 *      uma tabela ainda não existir, o app cai para o modo local e avisa
 *      no selo de sincronização — nada é perdido.
 *
 * Espaços (ver auth.js e README.md):
 *   - Pessoal: workspace_id = uid do usuário logado (ou 'local-pessoal'
 *     sem login). Só a pessoa vê os próprios dados.
 *   - Casal: workspace_id = id do workspace compartilhado (tabela
 *     workspaces + workspace_members) — Robson e Yanca usam o MESMO id,
 *     por isso veem os mesmos dados. Sem login, o id é 'local-casal'.
 *
 * Migração automática: na primeira abertura com o Supabase configurado,
 * se a tabela estiver vazia e já houver dados locais, eles são enviados
 * ao Supabase uma única vez (por espaço).
 */

const LS_KEY_CASAL = "seiva-casal-novos-v1";
const LS_KEY_PESSOAL = "seiva-casal-pessoal-v1";
const LS_KEY_METAS = "seiva-casal-metas-v1"; // { casal: {Categoria: valor}, pessoal: {...} }
const LS_KEY_FIXAS = "seiva-casal-fixas-v1"; // [{id, espaco, descricao, valor, categoria, dia}]
const LS_KEY_CARTOES = "seiva-casal-cartoes-v1"; // [{id, espaco, nome, banco, pessoa}]
const LS_KEY_ESPACO = "seiva-casal-espaco-v1"; // 'casal' | 'pessoal'
const SS_KEY_ESPACO = LS_KEY_ESPACO; // mesma chave no sessionStorage (sobrevive à navegação na mesma aba mesmo se o localStorage falhar)
const SUPABASE_TABLE = "lancamentos";
const SUPABASE_METAS = "metas";
const SUPABASE_FIXAS = "despesas_fixas";
const SUPABASE_CARTOES = "cartoes";
const SUPABASE_CDN =
  "https://cdn.jsdelivr.net/npm/@supabase/supabase-js@2/dist/umd/supabase.min.js";

const Store = {
  // "loading" = carregando (antes de saber) · "local" = só neste aparelho
  // "sync" = sincronizado · "offline" = sem conexão (modo local).
  // Começa "loading": mostrar "Só neste aparelho" antes de carregar
  // fazia o selo piscar a cada abertura de página.
  status: "loading",
  configured: false,
  client: null,
  uid: null,
  space: { tipo: "casal", workspaceId: "local-casal", nome: "Casal" },
  spaces: [],
  novos: [],
  metas: {},
  fixas: [],
  cartoes: [],
  _onStatus: [],

  onStatusChange(fn) {
    this._onStatus.push(fn);
  },
  _setStatus(s) {
    this.status = s;
    this._onStatus.forEach((fn) => {
      try {
        fn(s);
      } catch (e) {
        console.warn("Store status listener", e);
      }
    });
  },

  newId() {
    if (typeof crypto !== "undefined" && crypto.randomUUID) return crypto.randomUUID();
    return `novo-${Date.now()}-${Math.floor(Math.random() * 1e9)}`;
  },

  /* ---------- Espaço atual ---------- */

  // Lê sessionStorage primeiro (mesma aba, sobrevive à navegação mesmo
  // se o localStorage falhar), depois localStorage. Se só o sessionStorage
  // tiver a escolha, tenta curar o localStorage para as próximas abas.
  _savedSpaceTipo() {
    const valido = (t) => (t === "pessoal" || t === "casal" ? t : null);
    try {
      const s = valido(sessionStorage.getItem(SS_KEY_ESPACO));
      if (s) {
        try {
          if (localStorage.getItem(LS_KEY_ESPACO) !== s) localStorage.setItem(LS_KEY_ESPACO, s);
        } catch (e) { /* segue com o sessionStorage */ }
        return s;
      }
    } catch (e) { /* sem sessionStorage, tenta o localStorage */ }
    try {
      const t = localStorage.getItem(LS_KEY_ESPACO);
      return valido(t) || "casal";
    } catch {
      return "casal";
    }
  },

  // O usuário já escolheu um espaço alguma vez? Sem escolha salva, o
  // padrão é Casal — mas só faz sentido se o Casal existir; senão o
  // app abria no Casal vazio (só com o convite) para quem acabou de criar
  // a conta, quando o Pessoal já existe.
  _hasSavedSpaceTipo() {
    try {
      if (localStorage.getItem(LS_KEY_ESPACO) !== null) return true;
    } catch (e) { /* tenta o sessionStorage */ }
    try {
      return sessionStorage.getItem(SS_KEY_ESPACO) !== null;
    } catch {
      return false;
    }
  },

  // Grava nos dois armazenamentos e confere a leitura: se o localStorage
  // falhar (ex.: bloqueado no iPhone), o sessionStorage segura a escolha
  // na navegação entre páginas da mesma aba.
  _saveSpaceTipo(tipo) {
    try {
      localStorage.setItem(LS_KEY_ESPACO, tipo);
    } catch (e) { /* sem localStorage, segue */ }
    try {
      sessionStorage.setItem(SS_KEY_ESPACO, tipo);
    } catch (e) { /* sem sessionStorage, segue */ }
    if (this._savedSpaceTipo() !== tipo) {
      console.warn("Espaço não ficou salvo neste aparelho; vai voltar ao padrão ao trocar de aba.");
    }
  },

  _localSpace(tipo) {
    return {
      tipo,
      workspaceId: tipo === "pessoal" ? "local-pessoal" : "local-casal",
      nome: tipo === "pessoal" ? "Pessoal" : "Casal",
      codigo: null,
    };
  },

  _novosKey(tipo) {
    return tipo === "pessoal" ? LS_KEY_PESSOAL : LS_KEY_CASAL;
  },

  /* ---------- Normalização ---------- */

  normalize(tx) {
    return {
      id: tx.id || this.newId(),
      data: tx.data,
      hora: tx.hora || "",
      pessoa: tx.pessoa,
      origem: tx.origem || "App",
      pagamento: tx.pagamento,
      local: tx.local,
      valor: Math.round(Number(tx.valor) * 100) / 100,
      cartao: tx.cartao || "Não identificado",
      categoria: tx.categoria || "Outros",
      kind: tx.kind || "expense",
      historico: Boolean(tx.historico), // true = linha do histórico migrado (259); nunca mostra "excluir"
      criado_em: tx.criado_em || tx.created_at || "", // do banco; ordena o mais recente primeiro quando não há hora
      base: false,
      espaco: tx.espaco || (this.space ? this.space.tipo : "casal"),
      workspace_id: tx.workspace_id || null,
      user_id: tx.user_id || null,
    };
  },

  /* ---------- localStorage ---------- */

  loadLocalNovos(tipo) {
    try {
      const raw = localStorage.getItem(this._novosKey(tipo || "casal"));
      const arr = raw ? JSON.parse(raw) : [];
      return Array.isArray(arr)
        ? arr.map((t) => this.normalize({ ...t, espaco: tipo || "casal" }))
        : [];
    } catch {
      return [];
    }
  },

  // Compatibilidade: o app antigo chamava loadLocal() sem argumento.
  loadLocal() {
    return this.loadLocalNovos(this.space ? this.space.tipo : "casal");
  },

  saveLocalNovos(tipo, arr) {
    try {
      localStorage.setItem(this._novosKey(tipo), JSON.stringify(arr));
    } catch (e) {
      console.warn("Não foi possível salvar no localStorage", e);
    }
  },

  saveLocal(arr) {
    this.saveLocalNovos(this.space ? this.space.tipo : "casal", arr);
  },

  loadLocalMetas() {
    try {
      const raw = localStorage.getItem(LS_KEY_METAS);
      const obj = raw ? JSON.parse(raw) : {};
      return obj && typeof obj === "object" ? obj : {};
    } catch {
      return {};
    }
  },

  saveLocalMetas(map) {
    try {
      localStorage.setItem(LS_KEY_METAS, JSON.stringify(map));
    } catch (e) {
      console.warn("Não foi possível salvar metas no localStorage", e);
    }
  },

  loadLocalFixas() {
    try {
      const raw = localStorage.getItem(LS_KEY_FIXAS);
      const arr = raw ? JSON.parse(raw) : [];
      return Array.isArray(arr) ? arr : [];
    } catch {
      return [];
    }
  },

  saveLocalFixas(arr) {
    try {
      localStorage.setItem(LS_KEY_FIXAS, JSON.stringify(arr));
    } catch (e) {
      console.warn("Não foi possível salvar despesas fixas no localStorage", e);
    }
  },

  loadLocalCartoes() {
    try {
      const raw = localStorage.getItem(LS_KEY_CARTOES);
      const arr = raw ? JSON.parse(raw) : [];
      return Array.isArray(arr) ? arr : [];
    } catch {
      return [];
    }
  },

  saveLocalCartoes(arr) {
    try {
      localStorage.setItem(LS_KEY_CARTOES, JSON.stringify(arr));
    } catch (e) {
      console.warn("Não foi possível salvar cartões no localStorage", e);
    }
  },

  /* ---------- Conversão Supabase ---------- */

  _toRow(tx) {
    // historico NÃO é enviado: linhas novas nascem com o default false
    // do banco. Só a migração SQL marca historico=true — assim o app
    // continua funcionando mesmo antes da coluna existir no banco.
    return {
      id: tx.id,
      workspace_id: tx.workspace_id || this.space.workspaceId,
      user_id: tx.user_id || this.uid,
      data: tx.data,
      hora: tx.hora || "",
      pessoa: tx.pessoa,
      origem: tx.origem || "App",
      pagamento: tx.pagamento,
      local: tx.local,
      valor: tx.valor,
      cartao: tx.cartao,
      categoria: tx.categoria,
      kind: tx.kind || "expense",
    };
  },

  _fromRow(r) {
    return this.normalize({
      id: r.id,
      workspace_id: r.workspace_id,
      user_id: r.user_id,
      data: r.data,
      hora: r.hora || "",
      pessoa: r.pessoa,
      origem: r.origem || "App",
      pagamento: r.pagamento,
      local: r.local,
      valor: Number(r.valor),
      cartao: r.cartao,
      categoria: r.categoria,
      kind: r.kind || "expense",
      historico: Boolean(r.historico),
      criado_em: r.created_at || "",
    });
  },

  _loadClientScript() {
    return new Promise((resolve, reject) => {
      if (typeof window !== "undefined" && window.supabase) return resolve();
      const s = document.createElement("script");
      s.src = SUPABASE_CDN;
      s.onload = resolve;
      s.onerror = () => reject(new Error("Falha ao carregar a biblioteca do Supabase (CDN)"));
      document.head.appendChild(s);
      setTimeout(() => reject(new Error("Tempo esgotado ao carregar o Supabase")), 10000);
    });
  },

  _authOn() {
    return (
      this.configured &&
      typeof Auth !== "undefined" &&
      Auth.isEnabled()
    );
  },

  async _ensureClient() {
    if (this.client) return this.client;
    if (typeof Auth !== "undefined" && Auth._client) {
      this.client = Auth._client;
      return this.client;
    }
    await this._loadClientScript();
    const cfg = window.SEIVA_CONFIG || {};
    this.client = window.supabase.createClient(cfg.SUPABASE_URL, cfg.SUPABASE_ANON_KEY);
    if (typeof Auth !== "undefined") Auth._client = this.client;
    return this.client;
  },

  /* ---------- Carga por espaço ---------- */

  async _loadNovosFor(space) {
    const local = this.loadLocalNovos(space.tipo);
    if (!this._authOn() || !space.workspaceId || String(space.workspaceId).startsWith("local-")) {
      return local;
    }
    try {
      const client = await this._ensureClient();
      const { data, error } = await client
        .from(SUPABASE_TABLE)
        .select("*")
        .eq("workspace_id", space.workspaceId)
        .order("data", { ascending: true });
      if (error) throw error;
      const remote = (data || []).map((r) => this._fromRow(r));
      if (remote.length === 0 && local.length > 0) {
        // Primeira sincronização deste espaço: sobe o que estava só aqui.
        // Mas antes confere se essas linhas já existem no banco: uma cópia
        // local pode ser de um lançamento que mudou de espaço (bot, outro
        // aparelho) ou foi apagado — essa cópia NÃO volta para o banco e
        // sai do cache local, senão o lançamento aparece nos dois espaços.
        const ids = local.map((t) => t.id).filter(Boolean);
        const existentes = new Set();
        if (ids.length) {
          const { data: ex } = await client.from(SUPABASE_TABLE).select("id").in("id", ids);
          (ex || []).forEach((r) => existentes.add(r.id));
        }
        const novos = local.filter((t) => !existentes.has(t.id));
        if (novos.length) {
          const { error: upErr } = await client
            .from(SUPABASE_TABLE)
            .insert(novos.map((t) => this._toRow({ ...t, workspace_id: space.workspaceId })));
          if (upErr) throw upErr;
        }
        this.saveLocalNovos(space.tipo, novos);
        this._setStatus("sync");
        return novos;
      }
      this.saveLocalNovos(space.tipo, remote);
      this._setStatus("sync");
      return remote;
    } catch (e) {
      console.warn("Supabase indisponível para lançamentos, usando modo local:", e);
      this._setStatus("offline");
      return local;
    }
  },

  async _loadMetasFor(space) {
    const allLocal = this.loadLocalMetas();
    const local = allLocal[space.tipo] || {};
    if (!this._authOn() || !space.workspaceId || String(space.workspaceId).startsWith("local-")) {
      return local;
    }
    try {
      const client = await this._ensureClient();
      const { data, error } = await client
        .from(SUPABASE_METAS)
        .select("categoria,teto")
        .eq("workspace_id", space.workspaceId);
      if (error) throw error;
      const remote = {};
      (data || []).forEach((r) => {
        remote[r.categoria] = Number(r.teto);
      });
      if (Object.keys(remote).length === 0 && Object.keys(local).length > 0) {
        const rows = Object.entries(local).map(([categoria, valor]) => ({
          workspace_id: space.workspaceId,
          categoria,
          teto: valor,
        }));
        const { error: upErr } = await client.from(SUPABASE_METAS).upsert(rows);
        if (upErr) throw upErr;
        return local;
      }
      allLocal[space.tipo] = remote;
      this.saveLocalMetas(allLocal);
      return remote;
    } catch (e) {
      console.warn("Supabase indisponível para metas, usando modo local:", e);
      return local;
    }
  },

  async _loadFixasFor(space) {
    const localAll = this.loadLocalFixas();
    const local = localAll.filter((f) => (f.espaco || "casal") === space.tipo);
    if (!this._authOn() || !space.workspaceId || String(space.workspaceId).startsWith("local-")) {
      return local;
    }
    try {
      const client = await this._ensureClient();
      const { data, error } = await client
        .from(SUPABASE_FIXAS)
        .select("*")
        .eq("workspace_id", space.workspaceId)
        .order("descricao", { ascending: true });
      if (error) throw error;
      const remote = (data || []).map((r) => ({
        id: r.id,
        espaco: space.tipo,
        descricao: r.descricao,
        valor: Number(r.valor),
        categoria: r.categoria,
        dia: Number(r.dia),
        workspace_id: r.workspace_id,
      }));
      if (remote.length === 0 && local.length > 0) {
        // Só sobe o que é novo de verdade: uma cópia local de uma fixa
        // que já existe no banco (mudou de espaço ou foi apagada) não
        // volta para o banco e sai do cache local.
        const ids = local.map((f) => f.id).filter(Boolean);
        const existentes = new Set();
        if (ids.length) {
          const { data: ex } = await client.from(SUPABASE_FIXAS).select("id").in("id", ids);
          (ex || []).forEach((r) => existentes.add(r.id));
        }
        const novas = local.filter((f) => !existentes.has(f.id));
        if (novas.length) {
          const rows = novas.map((f) => ({
            id: f.id,
            workspace_id: space.workspaceId,
            descricao: f.descricao,
            valor: f.valor,
            categoria: f.categoria,
            dia: f.dia,
          }));
          const { error: upErr } = await client.from(SUPABASE_FIXAS).insert(rows);
          if (upErr) throw upErr;
        }
        const others = localAll.filter((f) => (f.espaco || "casal") !== space.tipo);
        this.saveLocalFixas([...others, ...novas]);
        return novas;
      }
      const others = localAll.filter((f) => (f.espaco || "casal") !== space.tipo);
      this.saveLocalFixas([...others, ...remote]);
      return remote;
    } catch (e) {
      console.warn("Supabase indisponível para despesas fixas, usando modo local:", e);
      return local;
    }
  },

  async _loadCartoesFor(space) {
    const localAll = this.loadLocalCartoes();
    const local = localAll.filter((c) => (c.espaco || "casal") === space.tipo);
    if (!this._authOn() || !space.workspaceId || String(space.workspaceId).startsWith("local-")) {
      return local;
    }
    try {
      const client = await this._ensureClient();
      const { data, error } = await client
        .from(SUPABASE_CARTOES)
        .select("*")
        .eq("workspace_id", space.workspaceId)
        .order("nome", { ascending: true });
      if (error) throw error;
      const remote = (data || []).map((r) => ({
        id: r.id,
        espaco: space.tipo,
        nome: r.nome,
        banco: r.banco,
        pessoa: r.pessoa,
        workspace_id: r.workspace_id,
      }));
      if (remote.length === 0 && local.length > 0) {
        // Só sobe o que é novo de verdade: uma cópia local de um cartão
        // que já existe no banco (mudou de espaço ou foi apagado) não
        // volta para o banco e sai do cache local.
        const ids = local.map((c) => c.id).filter(Boolean);
        const existentes = new Set();
        if (ids.length) {
          const { data: ex } = await client.from(SUPABASE_CARTOES).select("id").in("id", ids);
          (ex || []).forEach((r) => existentes.add(r.id));
        }
        const novos = local.filter((c) => !existentes.has(c.id));
        if (novos.length) {
          const rows = novos.map((c) => ({
            id: c.id,
            workspace_id: space.workspaceId,
            user_id: this.uid,
            nome: c.nome,
            banco: c.banco,
            pessoa: c.pessoa,
          }));
          const { error: upErr } = await client.from(SUPABASE_CARTOES).insert(rows);
          if (upErr) throw upErr;
        }
        const others = localAll.filter((c) => (c.espaco || "casal") !== space.tipo);
        this.saveLocalCartoes([...others, ...novos]);
        return novos;
      }
      const others = localAll.filter((c) => (c.espaco || "casal") !== space.tipo);
      this.saveLocalCartoes([...others, ...remote]);
      return remote;
    } catch (e) {
      console.warn("Supabase indisponível para cartões, usando modo local:", e);
      return local;
    }
  },

  /* ---------- Inicialização ---------- */

  async init() {
    const cfg = typeof window !== "undefined" ? window.SEIVA_CONFIG || {} : {};
    this.configured = Boolean(cfg.SUPABASE_URL && cfg.SUPABASE_ANON_KEY);

    // Espaços disponíveis
    if (this._authOn()) {
      try {
        const session = await Auth.getSession();
        this.uid = session && session.user ? session.user.id : null;
        const spaces = await Auth.loadSpaces();
        this.spaces = spaces && spaces.length ? spaces : [this._localSpace("pessoal"), this._localSpace("casal")];
      } catch (e) {
        console.warn("Não foi possível carregar espaços, usando modo local:", e);
        this.spaces = [this._localSpace("pessoal"), this._localSpace("casal")];
      }
    } else {
      this.spaces = [this._localSpace("pessoal"), this._localSpace("casal")];
      this.uid = null;
    }

    const tipoSalvo = this._savedSpaceTipo();
    const temCasal = this.spaces.some(
      (s) => s.tipo === "casal" && s.workspaceId && !String(s.workspaceId).startsWith("local-")
    );
    // Sem escolha salva e sem Casal criado, abre no Pessoal (que sempre
    // existe) em vez do Casal vazio. Com escolha salva, respeita ela.
    const tipo = this._hasSavedSpaceTipo() ? tipoSalvo : temCasal ? tipoSalvo : "pessoal";
    this.space =
      this.spaces.find((s) => s.tipo === tipo) ||
      this.spaces.find((s) => s.tipo === "casal") ||
      this.spaces[0];

    this.novos = await this._loadNovosFor(this.space);
    this.metas = await this._loadMetasFor(this.space);
    this.fixas = await this._loadFixasFor(this.space);
    this.cartoes = await this._loadCartoesFor(this.space);
    // Se nenhum carregamento definiu o estado (ex.: espaços locais),
    // resolve aqui — nunca deixa o selo preso em "carregando".
    if (this.status === "loading") this._setStatus(this._authOn() ? "offline" : "local");
    return this.novos;
  },

  // Troca de espaço (Pessoal ↔ Casal): recarrega os dados do novo espaço.
  async switchSpace(tipo) {
    const next =
      this.spaces.find((s) => s.tipo === tipo) || this._localSpace(tipo);
    this.space = next;
    this._saveSpaceTipo(tipo);
    this.novos = await this._loadNovosFor(next);
    this.metas = await this._loadMetasFor(next);
    this.fixas = await this._loadFixasFor(next);
    this.cartoes = await this._loadCartoesFor(next);
    return { novos: this.novos, metas: this.metas, fixas: this.fixas, cartoes: this.cartoes };
  },

  /* ---------- Lançamentos novos ---------- */

  async add(tx, currentList) {
    const item = this.normalize({
      ...tx,
      espaco: this.space.tipo,
      workspace_id: this.space.workspaceId,
      user_id: this.uid,
    });
    const next = [...currentList, item];
    if (this._authOn() && this.space.workspaceId && !String(this.space.workspaceId).startsWith("local-")) {
      try {
        const client = await this._ensureClient();
        const { error } = await client.from(SUPABASE_TABLE).insert(this._toRow(item));
        if (error) throw error;
        this.saveLocalNovos(this.space.tipo, next);
        this._setStatus("sync");
      } catch (e) {
        console.warn("Não foi possível sincronizar, salvo só neste aparelho:", e);
        this.saveLocalNovos(this.space.tipo, next);
        this._setStatus("offline");
      }
    } else {
      this.saveLocalNovos(this.space.tipo, next);
    }
    return next;
  },

  async remove(id, currentList) {
    const next = currentList.filter((t) => t.id !== id);
    if (this._authOn() && this.space.workspaceId && !String(this.space.workspaceId).startsWith("local-")) {
      try {
        const client = await this._ensureClient();
        const { error } = await client
          .from(SUPABASE_TABLE)
          .delete()
          .eq("id", id)
          .eq("workspace_id", this.space.workspaceId);
        if (error) throw error;
        this._setStatus("sync");
      } catch (e) {
        console.warn("Não foi possível apagar no Supabase, apagado só aqui:", e);
        this._setStatus("offline");
      }
    }
    this.saveLocalNovos(this.space.tipo, next);
    return next;
  },

  // Atualiza um lançamento feito no app (editar). O histórico nunca chega
  // aqui — não há botão de editar para ele — e a policy do banco também
  // barra alterar histórico. Devolve a lista atualizada.
  async update(id, patch, currentList) {
    const next = (currentList || []).map((t) => (t.id === id ? { ...t, ...patch } : t));
    const item = next.find((t) => t.id === id);
    if (item && !item.historico && this._authOn() && this.space.workspaceId && !String(this.space.workspaceId).startsWith("local-")) {
      try {
        const client = await this._ensureClient();
        const { error } = await client
          .from(SUPABASE_TABLE)
          .update(this._toRow({ ...item, workspace_id: this.space.workspaceId }))
          .eq("id", id)
          .eq("workspace_id", this.space.workspaceId);
        if (error) throw error;
        this._setStatus("sync");
      } catch (e) {
        console.warn("Não foi possível atualizar no Supabase, atualizado só aqui:", e);
        this._setStatus("offline");
      }
    }
    this.saveLocalNovos(this.space.tipo, next);
    return next;
  },

  // Apaga SÓ os lançamentos feitos no app. O histórico migrado
  // (historico=true) nunca é apagado por aqui — nem no Supabase
  // (filtro historico=false) nem no cache local — e a policy de delete
  // do banco também barra apagar histórico. Devolve as linhas que ficam.
  async clear(currentList) {
    const kept = (currentList || []).filter((t) => t.historico);
    if (this._authOn() && this.space.workspaceId && !String(this.space.workspaceId).startsWith("local-")) {
      try {
        const client = await this._ensureClient();
        const { error } = await client
          .from(SUPABASE_TABLE)
          .delete()
          .eq("workspace_id", this.space.workspaceId)
          .eq("historico", false);
        if (error) throw error;
        this._setStatus("sync");
      } catch (e) {
        console.warn("Não foi possível apagar no Supabase, apagado só aqui:", e);
        this._setStatus("offline");
      }
    }
    this.saveLocalNovos(this.space.tipo, kept);
    return kept;
  },

  /* ---------- Metas mensais por categoria ---------- */

  async setMeta(categoria, valor) {
    // Apagar = null/undefined ou valor inválido/negativo. Zero é meta válida
    // (não gastar nada na categoria); campo vazio chega como NaN e apaga.
    const apagar = valor === null || valor === undefined;
    const v = Number(valor);
    const tipo = this.space.tipo;
    const all = this.loadLocalMetas();
    if (!all[tipo]) all[tipo] = {};
    if (apagar || !Number.isFinite(v) || v < 0) {
      delete all[tipo][categoria];
    } else {
      all[tipo][categoria] = Math.round(v * 100) / 100;
    }
    this.metas = all[tipo];
    this.saveLocalMetas(all);
    if (this._authOn() && this.space.workspaceId && !String(this.space.workspaceId).startsWith("local-")) {
      try {
        const client = await this._ensureClient();
        if (apagar || !Number.isFinite(v) || v < 0) {
          await client
            .from(SUPABASE_METAS)
            .delete()
            .eq("workspace_id", this.space.workspaceId)
            .eq("categoria", categoria);
        } else {
          const { error } = await client.from(SUPABASE_METAS).upsert(
            { workspace_id: this.space.workspaceId, categoria, teto: this.metas[categoria] },
            { onConflict: "workspace_id,categoria" },
          );
          if (error) throw error;
        }
        this._setStatus("sync");
      } catch (e) {
        console.warn("Não foi possível sincronizar a meta, salva só aqui:", e);
        this._setStatus("offline");
      }
    }
    return this.metas;
  },

  /* ---------- Despesas fixas ---------- */

  async addFixa(fixa) {
    const item = {
      id: fixa.id || this.newId(),
      espaco: this.space.tipo,
      workspace_id: this.space.workspaceId,
      descricao: String(fixa.descricao || "").trim(),
      valor: Math.round(Number(fixa.valor) * 100) / 100,
      categoria: fixa.categoria || "Outros",
      dia: Math.min(31, Math.max(1, Number(fixa.dia) || 1)),
      tipo: fixa.tipo === "recorrente" ? "recorrente" : "fixa",
    };
    const next = [...this.fixas, item];
    this.fixas = next;
    const all = this.loadLocalFixas().filter((f) => (f.espaco || "casal") !== this.space.tipo);
    this.saveLocalFixas([...all, ...next]);
    if (this._authOn() && this.space.workspaceId && !String(this.space.workspaceId).startsWith("local-")) {
      try {
        const client = await this._ensureClient();
        const { error } = await client.from(SUPABASE_FIXAS).insert({
          id: item.id,
          workspace_id: this.space.workspaceId,
          descricao: item.descricao,
          valor: item.valor,
          categoria: item.categoria,
          dia: item.dia,
          tipo: item.tipo,
        });
        if (error) throw error;
        this._setStatus("sync");
      } catch (e) {
        console.warn("Não foi possível sincronizar a despesa fixa, salva só aqui:", e);
        this._setStatus("offline");
      }
    }
    return next;
  },

  async removeFixa(id) {
    const next = this.fixas.filter((f) => f.id !== id);
    this.fixas = next;
    const all = this.loadLocalFixas().filter((f) => (f.espaco || "casal") !== this.space.tipo);
    this.saveLocalFixas([...all, ...next]);
    if (this._authOn() && this.space.workspaceId && !String(this.space.workspaceId).startsWith("local-")) {
      try {
        const client = await this._ensureClient();
        const { error } = await client
          .from(SUPABASE_FIXAS)
          .delete()
          .eq("id", id)
          .eq("workspace_id", this.space.workspaceId);
        if (error) throw error;
        this._setStatus("sync");
      } catch (e) {
        console.warn("Não foi possível apagar a despesa fixa no Supabase, apagada só aqui:", e);
        this._setStatus("offline");
      }
    }
    return next;
  },

  /* ---------- Cartões e contas ---------- */

  async addCartao(cartao) {
    const item = {
      id: cartao.id || this.newId(),
      espaco: this.space.tipo,
      workspace_id: this.space.workspaceId,
      nome: String(cartao.nome || "").trim(),
      banco: String(cartao.banco || "").trim(),
      pessoa: String(cartao.pessoa || "").trim(),
    };
    const next = [...this.cartoes, item];
    this.cartoes = next;
    const all = this.loadLocalCartoes().filter((c) => (c.espaco || "casal") !== this.space.tipo);
    this.saveLocalCartoes([...all, ...next]);
    if (this._authOn() && this.space.workspaceId && !String(this.space.workspaceId).startsWith("local-")) {
      try {
        const client = await this._ensureClient();
        const { error } = await client.from(SUPABASE_CARTOES).insert({
          id: item.id,
          workspace_id: this.space.workspaceId,
          user_id: this.uid,
          nome: item.nome,
          banco: item.banco,
          pessoa: item.pessoa,
        });
        if (error) throw error;
        this._setStatus("sync");
      } catch (e) {
        console.warn("Não foi possível sincronizar o cartão, salvo só aqui:", e);
        this._setStatus("offline");
      }
    }
    return next;
  },

  async removeCartao(id) {
    const next = this.cartoes.filter((c) => c.id !== id);
    this.cartoes = next;
    const all = this.loadLocalCartoes().filter((c) => (c.espaco || "casal") !== this.space.tipo);
    this.saveLocalCartoes([...all, ...next]);
    if (this._authOn() && this.space.workspaceId && !String(this.space.workspaceId).startsWith("local-")) {
      try {
        const client = await this._ensureClient();
        const { error } = await client
          .from(SUPABASE_CARTOES)
          .delete()
          .eq("id", id)
          .eq("workspace_id", this.space.workspaceId);
        if (error) throw error;
        this._setStatus("sync");
      } catch (e) {
        console.warn("Não foi possível apagar o cartão no Supabase, apagado só aqui:", e);
        this._setStatus("offline");
      }
    }
    return next;
  },
};
