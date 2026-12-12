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
const LS_KEY_CONTAS = "seiva-casal-contas-v1"; // [{...conta, espaco}]
const LS_KEY_CONTAS_PAG = "seiva-casal-contas-pag-v1"; // [{conta_id, mes, pago_em, espaco}]
const LS_KEY_ENTRADAS = "seiva-casal-entradas-v1"; // [{...entrada, espaco}]
const LS_KEY_ESPACO = "seiva-casal-espaco-v1"; // 'casal' | 'pessoal'
const SS_KEY_ESPACO = LS_KEY_ESPACO; // mesma chave no sessionStorage (sobrevive à navegação na mesma aba mesmo se o localStorage falhar)
const SUPABASE_TABLE = "lancamentos";
const SUPABASE_METAS = "metas";
const SUPABASE_FIXAS = "despesas_fixas";
const SUPABASE_CARTOES = "cartoes";
const SUPABASE_CONTAS = "contas";
const SUPABASE_CONTAS_PAG = "contas_pagamentos";
const SUPABASE_ENTRADAS = "entradas";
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
  contas: [], // [{id, descricao, classe, categoria, conta_pagamento, banco, dia, valor_total, parcelas, valor_parcela, split_user_id, split_pct, inicio_mes, ativa}] do espaço atual
  contasPag: [], // [{conta_id, mes, pago_em}] baixas do espaço atual
  entradas: [], // [{id, descricao, valor, dia, pessoa}] entradas do espaço atual
  contasPorEspaco: null, // { pessoal: {contas, pagamentos, entradas}, casal: {...} } — carregado sob demanda pela aba Contas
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

  _dataKey(key) {
    if (!this.configured) return key;
    return `${key}:conta:${this.uid || "sem-sessao"}`;
  },

  _novosKey(tipo) {
    return this._dataKey(tipo === "pessoal" ? LS_KEY_PESSOAL : LS_KEY_CASAL);
  },

  /* ---------- Normalização ---------- */

  normalize(tx) {
    return {
      id: tx.id || this.newId(),
      despesa_fixa_id: tx.despesa_fixa_id || null,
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
      const raw = localStorage.getItem(this._dataKey(LS_KEY_METAS));
      const obj = raw ? JSON.parse(raw) : {};
      return obj && typeof obj === "object" ? obj : {};
    } catch {
      return {};
    }
  },

  saveLocalMetas(map) {
    try {
      localStorage.setItem(this._dataKey(LS_KEY_METAS), JSON.stringify(map));
    } catch (e) {
      console.warn("Não foi possível salvar metas no localStorage", e);
    }
  },

  loadLocalFixas() {
    try {
      const raw = localStorage.getItem(this._dataKey(LS_KEY_FIXAS));
      const arr = raw ? JSON.parse(raw) : [];
      return Array.isArray(arr) ? arr : [];
    } catch {
      return [];
    }
  },

  saveLocalFixas(arr) {
    try {
      localStorage.setItem(this._dataKey(LS_KEY_FIXAS), JSON.stringify(arr));
    } catch (e) {
      console.warn("Não foi possível salvar despesas fixas no localStorage", e);
    }
  },

  loadLocalCartoes() {
    try {
      const raw = localStorage.getItem(this._dataKey(LS_KEY_CARTOES));
      const arr = raw ? JSON.parse(raw) : [];
      return Array.isArray(arr) ? arr : [];
    } catch {
      return [];
    }
  },

  saveLocalCartoes(arr) {
    try {
      localStorage.setItem(this._dataKey(LS_KEY_CARTOES), JSON.stringify(arr));
    } catch (e) {
      console.warn("Não foi possível salvar cartões no localStorage", e);
    }
  },

  /* ---------- Contas (aba Contas): normalização + localStorage ---------- */

  _mesAtual() {
    const d = new Date();
    return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, "0")}`;
  },

  normalizeConta(c) {
    // "Parcelas" = quantas FALTAM (número da planilha; a baixa consome 1).
    // Pode ser 0 (quitada). O valor da parcela é fixo e vem guardado.
    const parcelas = Number.isFinite(Number(c.parcelas)) ? Math.max(0, Math.floor(Number(c.parcelas))) : 1;
    const valorTotal = Math.round(Number(c.valor_total ?? c.valorTotal ?? c.valor) * 100) / 100;
    const valorParcela = Number(c.valor_parcela ?? c.valorParcela);
    return {
      id: c.id || this.newId(),
      espaco: c.espaco || (this.space ? this.space.tipo : "casal"),
      workspace_id: c.workspace_id || null,
      user_id: c.user_id || null,
      descricao: String(c.descricao || "").trim(),
      categoria_gasto: c.categoria_gasto || "Outros",
      classe: ["Fixa", "Variável", "Extra"].includes(c.classe) ? c.classe : "Fixa",
      categoria: c.categoria === "Parcelado" ? "Parcelado" : "Única",
      conta_pagamento: String(c.conta_pagamento || c.conta || "Conta Conjunta").trim(),
      banco: String(c.banco || "").trim(),
      dia: Math.min(31, Math.max(1, Number(c.dia ?? c.dia_vencimento) || 1)),
      valor_total: valorTotal,
      parcelas,
      valor_parcela: Number.isFinite(valorParcela) && valorParcela > 0
        ? Math.round(valorParcela * 100) / 100
        : (parcelas > 0 ? Math.round((valorTotal / parcelas) * 100) / 100 : Math.round(valorTotal * 100) / 100),
      split_user_id: c.split_user_id || null,
      split_pct: Math.min(100, Math.max(0, Number(c.split_pct) ?? 50)),
      inicio_mes: c.inicio_mes || null,
      ativa: c.ativa !== false,
    };
  },

  normalizeEntrada(e) {
    return {
      id: e.id || this.newId(),
      espaco: e.espaco || (this.space ? this.space.tipo : "casal"),
      workspace_id: e.workspace_id || null,
      user_id: e.user_id || null,
      descricao: String(e.descricao || "").trim(),
      valor: Math.round(Number(e.valor) * 100) / 100,
      dia: e.dia === null || e.dia === undefined || e.dia === "" ? null : Math.min(31, Math.max(1, Number(e.dia) || 1)),
      pessoa: String(e.pessoa || "").trim(),
    };
  },

  loadLocalContas() {
    try {
      const raw = localStorage.getItem(this._dataKey(LS_KEY_CONTAS));
      const arr = raw ? JSON.parse(raw) : [];
      return Array.isArray(arr) ? arr.map((c) => this.normalizeConta(c)) : [];
    } catch {
      return [];
    }
  },

  saveLocalContas(arr) {
    try {
      localStorage.setItem(this._dataKey(LS_KEY_CONTAS), JSON.stringify(arr));
    } catch (e) {
      console.warn("Não foi possível salvar contas no localStorage", e);
    }
  },

  loadLocalContasPag() {
    try {
      const raw = localStorage.getItem(this._dataKey(LS_KEY_CONTAS_PAG));
      const arr = raw ? JSON.parse(raw) : [];
      return Array.isArray(arr) ? arr : [];
    } catch {
      return [];
    }
  },

  saveLocalContasPag(arr) {
    try {
      localStorage.setItem(this._dataKey(LS_KEY_CONTAS_PAG), JSON.stringify(arr));
    } catch (e) {
      console.warn("Não foi possível salvar baixas no localStorage", e);
    }
  },

  loadLocalEntradas() {
    try {
      const raw = localStorage.getItem(this._dataKey(LS_KEY_ENTRADAS));
      const arr = raw ? JSON.parse(raw) : [];
      return Array.isArray(arr) ? arr.map((e) => this.normalizeEntrada(e)) : [];
    } catch {
      return [];
    }
  },

  saveLocalEntradas(arr) {
    try {
      localStorage.setItem(this._dataKey(LS_KEY_ENTRADAS), JSON.stringify(arr));
    } catch (e) {
      console.warn("Não foi possível salvar entradas no localStorage", e);
    }
  },

  /* ---------- Conversão Supabase ---------- */

  _toRow(tx) {
    // historico NÃO é enviado: linhas novas nascem com o default false
    // do banco. Só a migração SQL marca historico=true — assim o app
    // continua funcionando mesmo antes da coluna existir no banco.
    return {
      id: tx.id,
      despesa_fixa_id: tx.despesa_fixa_id || null,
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
      despesa_fixa_id: r.despesa_fixa_id || null,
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
        tipo: r.tipo || "fixa",
        conta_id: r.conta_id || null,
        arquivada: !!r.arquivada,
        unificacao_revisar: !!r.unificacao_revisar,
        parcelas: r.parcelas || null,
        inicio_mes: r.inicio_mes || null,
        valor_total: r.valor_total == null ? null : Number(r.valor_total),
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
        fechamento_dia: r.fechamento_dia || null,
        vencimento_dia: r.vencimento_dia || null,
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
            fechamento_dia: c.fechamento_dia || null,
            vencimento_dia: c.vencimento_dia || null,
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

  /* ---------- Contas, baixas e entradas (aba Contas) ---------- */

  // Carrega o pacote completo de um espaço: contas + baixas + entradas.
  // Segue o mesmo padrão das fixas/cartões: Supabase quando configurado,
  // localStorage como cache/offline, e subida única do que estava só local
  // (só o que é novo de verdade, conferindo os ids no banco).
  async _loadContasBundleFor(space) {
    const localAll = this.loadLocalContas();
    const local = localAll.filter((c) => (c.espaco || "casal") === space.tipo);
    const localPagAll = this.loadLocalContasPag();
    const localPag = localPagAll.filter((p) => (p.espaco || "casal") === space.tipo);
    const localEntAll = this.loadLocalEntradas();
    const localEnt = localEntAll.filter((e) => (e.espaco || "casal") === space.tipo);
    let reconciliationCache={};try{reconciliationCache=JSON.parse(localStorage.getItem(this._dataKey("finance-reconciliation"))||"{}");}catch{}
    const vazio = { contas: local, pagamentos: localPag, entradas: localEnt, reconciliacoes:reconciliationCache[space.workspaceId]||[] };
    if (!this._authOn() || !space.workspaceId || String(space.workspaceId).startsWith("local-")) {
      return vazio;
    }
    try {
      const client = await this._ensureClient();
      // --- contas ---
      const { data, error } = await client
        .from(SUPABASE_CONTAS)
        .select("*")
        .eq("workspace_id", space.workspaceId)
        .order("dia_vencimento", { ascending: true });
      if (error) throw error;
      let remote = (data || []).map((r) => this.normalizeConta({
        id: r.id, espaco: space.tipo, workspace_id: r.workspace_id, user_id: r.user_id,
        descricao: r.descricao, classe: r.classe, categoria: r.categoria,
        conta_pagamento: r.conta_pagamento, banco: r.banco, dia: r.dia_vencimento,
        valor_total: Number(r.valor_total), parcelas: Number(r.parcelas),
        valor_parcela: Number(r.valor_parcela),
        split_user_id: r.split_user_id, split_pct: Number(r.split_pct),
        inicio_mes: r.inicio_mes, ativa: r.ativa !== false,
      }));
      if (remote.length === 0 && local.length > 0) {
        const ids = local.map((c) => c.id).filter(Boolean);
        const existentes = new Set();
        if (ids.length) {
          const { data: ex } = await client.from(SUPABASE_CONTAS).select("id").in("id", ids);
          (ex || []).forEach((r) => existentes.add(r.id));
        }
        const novas = local.filter((c) => !existentes.has(c.id));
        if (novas.length) {
          const rows = novas.map((c) => this._contaToRow(c, space.workspaceId));
          const { error: upErr } = await client.from(SUPABASE_CONTAS).insert(rows);
          if (upErr) throw upErr;
        }
        const others = localAll.filter((c) => (c.espaco || "casal") !== space.tipo);
        this.saveLocalContas([...others, ...novas]);
        remote = novas;
      } else {
        const others = localAll.filter((c) => (c.espaco || "casal") !== space.tipo);
        this.saveLocalContas([...others, ...remote]);
      }
      // --- baixas (só das contas deste espaço) ---
      const ids = remote.map((c) => c.id);
      let pagamentos = [];
      if (ids.length) {
        const { data: pag, error: pagErr } = await client
          .from(SUPABASE_CONTAS_PAG)
          .select("*")
          .in("conta_id", ids);
        if (pagErr) throw pagErr;
        pagamentos = (pag || []).map(p=>({...p,espaco:space.tipo}));
        if (pagamentos.length === 0 && localPag.length > 0) {
          const subidas = localPag.filter((p) => ids.includes(p.conta_id));
          const rows = subidas.map((p) => ({ conta_id: p.conta_id, mes: p.mes }));
          if (rows.length) {
            const { error: upErr } = await client.from(SUPABASE_CONTAS_PAG).upsert(rows, { onConflict: "conta_id,mes" });
            if (upErr) throw upErr;
          }
          const others = localPagAll.filter((p) => (p.espaco || "casal") !== space.tipo);
          this.saveLocalContasPag([...others, ...subidas]);
          pagamentos = subidas;
        } else {
          const others = localPagAll.filter((p) => (p.espaco || "casal") !== space.tipo);
          this.saveLocalContasPag([...others, ...pagamentos]);
        }
      }
      // --- entradas ---
      const { data: ent, error: entErr } = await client
        .from(SUPABASE_ENTRADAS)
        .select("*")
        .eq("workspace_id", space.workspaceId)
        .order("descricao", { ascending: true });
      if (entErr) throw entErr;
      let entradas = (ent || []).map((r) => this.normalizeEntrada({
        id: r.id, espaco: space.tipo, workspace_id: r.workspace_id, user_id: r.user_id,
        descricao: r.descricao, valor: Number(r.valor), dia: r.dia, pessoa: r.pessoa,
      }));
      if (entradas.length === 0 && localEnt.length > 0) {
        const idsE = localEnt.map((e) => e.id).filter(Boolean);
        const existentes = new Set();
        if (idsE.length) {
          const { data: ex } = await client.from(SUPABASE_ENTRADAS).select("id").in("id", idsE);
          (ex || []).forEach((r) => existentes.add(r.id));
        }
        const novas = localEnt.filter((e) => !existentes.has(e.id));
        if (novas.length) {
          const rows = novas.map((e) => ({
            id: e.id, workspace_id: space.workspaceId, user_id: this.uid,
            descricao: e.descricao, valor: e.valor, dia: e.dia, pessoa: e.pessoa,
          }));
          const { error: upErr } = await client.from(SUPABASE_ENTRADAS).insert(rows);
          if (upErr) throw upErr;
        }
        const others = localEntAll.filter((e) => (e.espaco || "casal") !== space.tipo);
        this.saveLocalEntradas([...others, ...novas]);
        entradas = novas;
      } else {
        const others = localEntAll.filter((e) => (e.espaco || "casal") !== space.tipo);
        this.saveLocalEntradas([...others, ...entradas]);
      }
      const reconciliation=await client.from("finance_account_reconciliation").select("conta_id,mes,manter_separado").eq("workspace_id",space.workspaceId);
      if(reconciliation.error)throw reconciliation.error;
      reconciliationCache[space.workspaceId]=reconciliation.data||[];
      try{localStorage.setItem(this._dataKey("finance-reconciliation"),JSON.stringify(reconciliationCache));}catch{}
      return { contas: remote, pagamentos, entradas, reconciliacoes:reconciliation.data||[] };
    } catch (e) {
      console.warn("Supabase indisponível para contas, usando modo local:", e);
      return vazio;
    }
  },

  _contaToRow(c, workspaceId) {
    return {
      id: c.id,
      workspace_id: workspaceId || c.workspace_id || this.space.workspaceId,
      user_id: c.user_id || this.uid,
      descricao: c.descricao,
      classe: c.classe,
      categoria_gasto: c.categoria_gasto || "Outros",
      categoria: c.categoria,
      conta_pagamento: c.conta_pagamento,
      banco: c.banco,
      dia_vencimento: c.dia,
      valor_total: c.valor_total,
      parcelas: c.parcelas,
      valor_parcela: c.valor_parcela,
      split_user_id: c.split_user_id || null,
      split_pct: c.split_pct,
      inicio_mes: c.inicio_mes || null,
      ativa: c.ativa !== false,
    };
  },

  // Carrega o pacote dos DOIS espaços (Pessoal + Casal) para a aba
  // Contas montar o resumo combinado (pessoais + parte do casal).
  async loadContasAll({ reuseCurrent = false } = {}) {
    const out = {};
    for (const space of this.spaces || []) {
      await this._respectMonthlyReset(space);
      out[space.tipo] = reuseCurrent && space.workspaceId === this.space.workspaceId && space.tipo === this.space.tipo
        ? { contas: this.contas, pagamentos: this.contasPag, entradas: this.entradas, reconciliacoes:this.reconciliacoes||[] }
        : await this._loadContasBundleFor(space);
    }
    this.contasPorEspaco = out;
    const cur = out[this.space.tipo] || { contas: [], pagamentos: [], entradas: [] };
    this.contas = cur.contas;
    this.contasPag = cur.pagamentos;
    this.entradas = cur.entradas;
    this.reconciliacoes=cur.reconciliacoes||[];
    return out;
  },

  // Recursos distintos usam caches distintos. O pacote de contas mantém
  // sua sequência interna para preservar a sincronização e as baixas.
  async _respectMonthlyReset(space){
    if(!this._authOn() || !space.workspaceId || String(space.workspaceId).startsWith("local-"))return;
    const client=await this._ensureClient();
    const result=await client.from("finance_monthly_resets").select("workspace_id,reset_em").eq("workspace_id",space.workspaceId);
    if(result.error)throw result.error;
    const reset=result.data?.[0];if(!reset)return;
    const cacheKey=this._dataKey("finance-monthly-reset-seen");
    let seen={};try{seen=JSON.parse(localStorage.getItem(cacheKey)||"{}");}catch{}
    if(seen[space.workspaceId]===reset.reset_em)return;
    this.saveLocalFixas(this.loadLocalFixas().filter(f=>(f.espaco||"casal")!==space.tipo));
    this.saveLocalContas(this.loadLocalContas().filter(c=>(c.espaco||"casal")!==space.tipo));
    this.saveLocalContasPag(this.loadLocalContasPag().filter(p=>(p.espaco||"casal")!==space.tipo));
    seen[space.workspaceId]=reset.reset_em;
    try{localStorage.setItem(cacheKey,JSON.stringify(seen));}catch{}
  },

  async _loadSpaceData(space) {
    await this._respectMonthlyReset(space);
    const [novos, metas, fixas, cartoes, bundle] = await Promise.all([
      this._loadNovosFor(space), this._loadMetasFor(space),
      this._loadFixasFor(space), this._loadCartoesFor(space),
      this._loadContasBundleFor(space),
    ]);
    return { novos, metas, fixas, cartoes, contas: bundle.contas, contasPag: bundle.pagamentos, entradas: bundle.entradas, reconciliacoes:bundle.reconciliacoes||[] };
  },

  /* ---------- Inicialização ---------- */

  async init() {
    const cfg = typeof window !== "undefined" ? window.SEIVA_CONFIG || {} : {};
    this.configured = Boolean(cfg.SUPABASE_URL && cfg.SUPABASE_ANON_KEY);
    this.uid = null;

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

    Object.assign(this, await this._loadSpaceData(this.space));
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
    Object.assign(this, await this._loadSpaceData(next));
    return { novos: this.novos, metas: this.metas, fixas: this.fixas, cartoes: this.cartoes, contas: this.contas, contasPag: this.contasPag, entradas: this.entradas };
  },

  // Atualização manual (botão "Atualizar") ou automática ao voltar para
  // a aba: busca tudo de novo no Supabase, sem usar o cache local como
  // resposta — o cache só é usado se a rede falhar. Não apaga nada: os
  // loaders já sobem o que estava só local (primeira sincronização).
  async refreshAll() {
    const space = this.space;
    const [novos, metas, fixas, cartoes] = await Promise.all([
      this._loadNovosFor(space), this._loadMetasFor(space),
      this._loadFixasFor(space), this._loadCartoesFor(space),
      this.loadContasAll(), // atualização explícita busca os dois espaços
    ]);
    Object.assign(this, { novos, metas, fixas, cartoes });
    return { novos: this.novos, metas: this.metas, fixas: this.fixas, cartoes: this.cartoes, contas: this.contas, contasPag: this.contasPag, entradas: this.entradas };
  },

  // Teste rápido de conexão com o Supabase (antes de atualizar): evita
  // dizer "atualizado" quando a rede falhou e só o cache foi lido.
  // Sem Supabase / sem login, não há nada para testar — volta true.
  async ping() {
    if (!this._authOn() || !this.space.workspaceId || String(this.space.workspaceId).startsWith("local-")) return true;
    try {
      const client = await this._ensureClient();
      const { error } = await client.from(SUPABASE_TABLE).select("id").limit(1);
      return !error;
    } catch (e) {
      return false;
    }
  },

  /* ---------- Lançamentos novos ---------- */

  async add(tx, currentList) {
    const item = this.normalize({
      ...tx,
      espaco: this.space.tipo,
      workspace_id: this.space.workspaceId,
      user_id: this.uid,
    });
    const next = currentList.some(t => t.id === item.id) ? currentList : [...currentList, item];
    if (this._authOn() && this.space.workspaceId && !String(this.space.workspaceId).startsWith("local-")) {
      try {
        const client = await this._ensureClient();
        const { error } = await client.from(SUPABASE_TABLE).upsert(this._toRow(item), { onConflict: "id", ignoreDuplicates: true });
        if (error) throw error;
        this.saveLocalNovos(this.space.tipo, next);
        this._setStatus("sync");
      } catch (e) {
        if (item.despesa_fixa_id) throw e;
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

  async addFixa(fixa) { return this.saveFixa(fixa); },
  async updateFixa(id, patch) {
    if (!this.fixas.some(f=>f.id===id)) throw new Error("Despesa não encontrada neste espaço.");
    return this.saveFixa(patch,id);
  },
  async saveFixa(fixa,id=null) {
    const item={id:id||this.newId(),espaco:this.space.tipo,workspace_id:this.space.workspaceId,
      descricao:String(fixa.descricao||"").trim(),valor:Math.round(Number(fixa.valor)*100)/100,
      categoria:fixa.categoria||"Outros",dia:Number(fixa.dia),
      tipo:fixa.tipo==="recorrente"?"recorrente":"fixa",parcelas:fixa.parcelas||null,
      inicio_mes:fixa.inicio_mes||null,valor_total:fixa.valor_total||null};
    if(!item.descricao || !Number.isFinite(item.valor) || item.valor<=0 || !Number.isInteger(item.dia) || item.dia<1 || item.dia>31)throw new Error("Confira os campos da despesa.");
    if(this._isRemote()){
      const client=await this._ensureClient();
      const {espaco,...row}=item;
      const result=id
        ? await client.from(SUPABASE_FIXAS).update(row).eq("id",id).eq("workspace_id",this.space.workspaceId).select("id")
        : await client.from(SUPABASE_FIXAS).insert(row).select("id");
      if(result.error)throw result.error;
      if(!result.data?.length)throw new Error("Não foi possível confirmar a gravação.");
      this._setStatus("sync");
    }
    const next=id?this.fixas.map(f=>f.id===id?item:f):[...this.fixas,item];
    this.fixas=next;
    const others=this.loadLocalFixas().filter(f=>(f.espaco||"casal")!==this.space.tipo);
    this.saveLocalFixas([...others,...next]);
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
      fechamento_dia: Number(cartao.fechamento_dia) || null,
      vencimento_dia: Number(cartao.vencimento_dia) || null,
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
          fechamento_dia: item.fechamento_dia,
          vencimento_dia: item.vencimento_dia,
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

  /* ---------- Contas (aba Contas): escrita ---------- */

  _isRemote() {
    return this._authOn() && this.space.workspaceId && !String(this.space.workspaceId).startsWith("local-");
  },

  _saveContasLocal() {
    const others = this.loadLocalContas().filter((c) => (c.espaco || "casal") !== this.space.tipo);
    this.saveLocalContas([...others, ...this.contas]);
  },

  async addConta(conta) {
    const item=this.normalizeConta({...conta,espaco:this.space.tipo,workspace_id:this.space.workspaceId,user_id:this.uid});
    if(!item.inicio_mes)item.inicio_mes=this._mesAtual();
    if(this._isRemote()){
      const client=await this._ensureClient();
      const result=await client.from(SUPABASE_CONTAS).insert(this._contaToRow(item,this.space.workspaceId)).select("id");
      if(result.error)throw result.error;
      if(!result.data?.length)throw new Error("A gravação não foi confirmada.");
      this._setStatus("sync");
    }
    this.contas=[...this.contas,item];this._saveContasLocal();return this.contas;
  },
  async updateConta(id,patch) {
    const cur=this.contas.find(c=>c.id===id);if(!cur)throw new Error("Despesa não encontrada neste espaço.");
    const merged=this.normalizeConta({...cur,...patch,id,espaco:this.space.tipo,workspace_id:this.space.workspaceId});
    if(this._isRemote()){
      const client=await this._ensureClient();
      const result=await client.from(SUPABASE_CONTAS).update(this._contaToRow(merged,this.space.workspaceId)).eq("id",id).eq("workspace_id",this.space.workspaceId).select("id");
      if(result.error)throw result.error;
      if(!result.data?.length)throw new Error("A alteração não foi confirmada.");
      this._setStatus("sync");
    }
    this.contas=this.contas.map(c=>c.id===id?merged:c);this._saveContasLocal();return this.contas;
  },

  async removeConta(id) {
    if(this._isRemote()){
      const client=await this._ensureClient();
      const result=await client.from(SUPABASE_CONTAS).delete().eq("id",id).eq("workspace_id",this.space.workspaceId).select("id");
      if(result.error)throw result.error;
      if(!result.data?.length)throw new Error("A exclusão não foi confirmada. Atualize a tela.");
      this._setStatus("sync");
    }
    this.contas=this.contas.filter(c=>c.id!==id);
    this.contasPag=this.contasPag.filter(p=>p.conta_id!==id);
    this._saveContasLocal();
    const others=this.loadLocalContasPag().filter(p=>(p.espaco||"casal")!==this.space.tipo);
    this.saveLocalContasPag([...others,...this.contasPag]);
    return this.contas;
  },

  // Dar baixa: registra o pagamento daquele mês. NÃO cria lançamento
  // (nunca duplica com os gastos). "Parcelas" = quantas FALTAM: a baixa
  // consome 1; quando chega a 0, a conta vira Quitada (ativa=false) e
  // sai das próximas listas.
  async darBaixa(contaId, mes) {
    const conta = this.contas.find((c) => c.id === contaId);
    if (!conta) return this.contasPag;
    if (this.contasPag.some((p) => p.conta_id === contaId && p.mes === mes)) return this.contasPag;
    const row = { conta_id: contaId, mes, pago_em: new Date().toISOString(), espaco: this.space.tipo,
      valor_pago:conta.valor_parcela,descricao_paga:conta.descricao,classe_paga:conta.classe,categoria_gasto_paga:conta.categoria_gasto||"Outros",pagamento_registrado:conta.conta_pagamento,banco_registrado:conta.banco,split_user_id_pago:conta.split_user_id,split_pct_pago:conta.split_pct };
    this.contasPag = [...this.contasPag, row];
    const othersPag = this.loadLocalContasPag().filter((p) => (p.espaco || "casal") !== this.space.tipo);
    this.saveLocalContasPag([...othersPag, ...this.contasPag]);
    let mudouConta = false;
    if (conta.categoria === "Parcelado") {
      if (Number(conta.parcelas) > 1) {
        conta.parcelas = Math.max(0, Number(conta.parcelas) - 1);
        mudouConta = true;
      } else if (mes === (conta.inicio_mes || mes)) {
        // 1 parcela no mês de início: conta avulsa de 1x (não Fixa quita;
        // Fixa repete todo mês e não consome nada).
        if (conta.classe !== "Fixa") { conta.ativa = false; mudouConta = true; }
      } else {
        // Última parcela de uma parcelada (começou em mês anterior).

        conta.ativa = false;
        mudouConta = true;
      }
    } else if (conta.classe !== "Fixa" && mes === (conta.inicio_mes || mes)) {
      conta.ativa = false; // avulsa (Única) paga no mês de início
      mudouConta = true;
    }
    if (mudouConta) {
      this._saveContasLocal();
    }
    if (this._isRemote()) {
      try {
        const client = await this._ensureClient();
        const { data, error } = await client
          .from(SUPABASE_CONTAS_PAG)
          .upsert({ conta_id: contaId, mes }, { onConflict: "conta_id,mes" }).select("*");
        if (error) throw error;
        if(data?.[0]){Object.assign(row,data[0]);this.saveLocalContasPag([...othersPag,...this.contasPag]);}
        if (mudouConta) {
          const { error: contaError } = await client.from(SUPABASE_CONTAS).update({ parcelas: conta.parcelas, ativa: conta.ativa }).eq("id", contaId);
          if (contaError) throw contaError;
        }
        this._setStatus("sync");
      } catch (e) {
        console.warn("Não foi possível sincronizar a baixa, salva só aqui:", e);
        this._setStatus("offline");
      }
    }
    return this.contasPag;
  },

  // Desfazer baixa: apaga o pagamento do mês e devolve a parcela que a
  // baixa tinha consumido. O padrão repetitivo Fixa de 1 parcela nunca
  // consome, então não devolve nada.
  async desfazerBaixa(contaId, mes) {
    const conta = this.contas.find((c) => c.id === contaId);
    const tinha = this.contasPag.some((p) => p.conta_id === contaId && p.mes === mes);
    this.contasPag = this.contasPag.filter((p) => !(p.conta_id === contaId && p.mes === mes));
    const othersPag = this.loadLocalContasPag().filter((p) => (p.espaco || "casal") !== this.space.tipo);
    this.saveLocalContasPag([...othersPag, ...this.contasPag]);
    let mudouConta = false;
    if (conta && tinha) {
      if (conta.categoria === "Parcelado") {
        if (conta.ativa === false) {
          if (Number(conta.parcelas) === 0) conta.parcelas = 1; // última parcela de volta
          conta.ativa = true;
          mudouConta = true;
        } else if (!(conta.classe === "Fixa" && Number(conta.parcelas) <= 1)) {
          conta.parcelas = Number(conta.parcelas) + 1;
          mudouConta = true;
        }
      } else if (conta.ativa === false) {
        conta.ativa = true;
        mudouConta = true;
      }
    }
    if (mudouConta) {
      this._saveContasLocal();
    }
    if (this._isRemote()) {
      try {
        const client = await this._ensureClient();
        const { error } = await client
          .from(SUPABASE_CONTAS_PAG)
          .delete()
          .eq("conta_id", contaId)
          .eq("mes", mes);
        if (error) throw error;
        if (mudouConta) {
          const { error: contaError } = await client.from(SUPABASE_CONTAS).update({ parcelas: conta.parcelas, ativa: conta.ativa }).eq("id", contaId);
          if (contaError) throw contaError;
        }
        this._setStatus("sync");
      } catch (e) {
        console.warn("Não foi possível desfazer a baixa no Supabase, desfeita só aqui:", e);
        this._setStatus("offline");
      }
    }
    return this.contasPag;
  },

  /* ---------- Entradas (aba Contas): escrita ---------- */

  _saveEntradasLocal() {
    const others = this.loadLocalEntradas().filter((e) => (e.espaco || "casal") !== this.space.tipo);
    this.saveLocalEntradas([...others, ...this.entradas]);
  },

  async addEntrada(entrada) {
    const item = this.normalizeEntrada({ ...entrada, espaco: this.space.tipo, workspace_id: this.space.workspaceId, user_id: this.uid });
    this.entradas = [...this.entradas, item];
    this._saveEntradasLocal();
    if (this._isRemote()) {
      try {
        const client = await this._ensureClient();
        const { error } = await client.from(SUPABASE_ENTRADAS).insert({
          id: item.id, workspace_id: this.space.workspaceId, user_id: this.uid,
          descricao: item.descricao, valor: item.valor, dia: item.dia, pessoa: item.pessoa,
        });
        if (error) throw error;
        this._setStatus("sync");
      } catch (e) {
        console.warn("Não foi possível sincronizar a entrada, salva só aqui:", e);
        this._setStatus("offline");
      }
    }
    return this.entradas;
  },

  async updateEntrada(id, patch) {
    const cur = this.entradas.find((e) => e.id === id);
    if (!cur) return this.entradas;
    const merged = this.normalizeEntrada({ ...cur, ...patch, id, espaco: this.space.tipo, workspace_id: this.space.workspaceId });
    this.entradas = this.entradas.map((e) => (e.id === id ? merged : e));
    this._saveEntradasLocal();
    if (this._isRemote()) {
      try {
        const client = await this._ensureClient();
        const { error } = await client
          .from(SUPABASE_ENTRADAS)
          .update({ descricao: merged.descricao, valor: merged.valor, dia: merged.dia, pessoa: merged.pessoa })
          .eq("id", id)
          .eq("workspace_id", this.space.workspaceId);
        if (error) throw error;
        this._setStatus("sync");
      } catch (e) {
        console.warn("Não foi possível atualizar a entrada no Supabase, atualizada só aqui:", e);
        this._setStatus("offline");
      }
    }
    return this.entradas;
  },

  async removeEntrada(id) {
    this.entradas = this.entradas.filter((e) => e.id !== id);
    this._saveEntradasLocal();
    if (this._isRemote()) {
      try {
        const client = await this._ensureClient();
        const { error } = await client
          .from(SUPABASE_ENTRADAS)
          .delete()
          .eq("id", id)
          .eq("workspace_id", this.space.workspaceId);
        if (error) throw error;
        this._setStatus("sync");
      } catch (e) {
        console.warn("Não foi possível apagar a entrada no Supabase, apagada só aqui:", e);
        this._setStatus("offline");
      }
    }
    return this.entradas;
  },
};
