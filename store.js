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
  "https://cdn.jsdelivr.net/npm/@supabase/supabase-js@2.121.0/dist/umd/supabase.js";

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
    if(this._pendingWrites>0&&(s==="sync"||s==="offline"))s="saving";
    else if(this._readFailed&&s==="sync")s="offline";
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
      fatura_confirmada_mes: tx.fatura_confirmada_mes || null,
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
      conta_pagamento: String(c.conta_pagamento || c.conta || "").trim(),
      banco: String(c.banco || "").trim(),
      forma_pagamento: String(c.forma_pagamento || "").trim(),
      pagamento_legado: c.pagamento_legado || null,
      dia: Math.min(31, Math.max(1, Number(c.dia ?? c.dia_vencimento) || 1)),
      valor_total: valorTotal,
      parcelas,
      parcelas_total:Number(c.parcelas_total)||null,
      valor_parcela: Number.isFinite(valorParcela) && valorParcela > 0
        ? Math.round(valorParcela * 100) / 100
        : (parcelas > 0 ? Math.round((valorTotal / parcelas) * 100) / 100 : Math.round(valorTotal * 100) / 100),
      split_user_id: c.split_user_id || null,
      split_pct: Number.isFinite(Number(c.split_pct))&&c.split_pct!=null?Math.min(100,Math.max(0,Number(c.split_pct))):50,
      inicio_mes: c.inicio_mes || null,
      recorrencia_variavel_desde: c.recorrencia_variavel_desde || null,
      valores_mensais: c.valores_mensais&&typeof c.valores_mensais==="object"&&!Array.isArray(c.valores_mensais)?c.valores_mensais:{},
      valores_fixos_vigencias:c.valores_fixos_vigencias&&typeof c.valores_fixos_vigencias==="object"&&!Array.isArray(c.valores_fixos_vigencias)?c.valores_fixos_vigencias:{},
      data_gasto: c.data_gasto || null,
      compra_lancamento_id: c.compra_lancamento_id || null,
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
      inicio_mes: typeof e.inicio_mes==="string" ? e.inicio_mes : null,
      vigencias: e.vigencias&&typeof e.vigencias==="object"&&!Array.isArray(e.vigencias)?e.vigencias:{},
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
      ...(tx.fatura_confirmada_mes ? {fatura_confirmada_mes:tx.fatura_confirmada_mes} : {}),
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
      fatura_confirmada_mes: r.fatura_confirmada_mes,
      historico: Boolean(r.historico),
      criado_em: r.created_at || "",
    });
  },

  _loadClientScript() {
    return new Promise((resolve, reject) => {
      if (typeof window !== "undefined" && window.supabase) return resolve();
      const s = document.createElement("script");
      // Artefato UMD original do npm, não a minificação dinâmica do CDN.
      s.integrity = "sha384-8iyj9fdzaHyaEbnrpV+/XO7DfQDpyCLUCXjvf8ZUSCdo2V6Tl2aFEkgp+PKsaN+p";
      s.crossOrigin = "anonymous";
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

  _preserveUnconfirmed(kind,space,local,remote){
    const keyOf=r=>r.id||(r.conta_id+":"+r.mes),ids=new Set(remote.map(keyOf));
    const missing=local.filter(r=>!ids.has(keyOf(r)));if(!missing.length)return;
    try{const key=this._dataKey("finance-local-recovery"),archive=JSON.parse(localStorage.getItem(key)||"{}"),section=space.workspaceId+":"+kind;
      const previous=archive[section]||[];archive[section]=[...new Map([...previous,...missing].map(r=>[keyOf(r),r])).values()];localStorage.setItem(key,JSON.stringify(archive));}
    catch(error){throw new Error("Não foi possível preservar cópias locais. Libere espaço no navegador antes de sincronizar.");}
  },
  async _fetchAll(query){
    const rows=[];for(let offset=0;;offset+=500){const r=await query().range(offset,offset+499);if(r.error)throw r.error;rows.push(...(r.data||[]));if((r.data||[]).length<500)return rows;}
  },

  async _loadNovosFor(space) {
    const local = this.loadLocalNovos(space.tipo);
    if (!this._authOn() || !space.workspaceId || String(space.workspaceId).startsWith("local-")) {
      return local;
    }
    try {
      const client = await this._ensureClient();
      const data=await this._fetchAll(()=>client.from(SUPABASE_TABLE).select("*").eq("workspace_id",space.workspaceId).order("data",{ascending:true}).order("id",{ascending:true}));
      const remote = (data || []).map((r) => this._fromRow(r));
      this._preserveUnconfirmed("gastos",space,local,remote);
      this.saveLocalNovos(space.tipo, remote);
      this._setStatus("sync");
      return remote;
    } catch (e) {
      console.warn("Supabase indisponível para lançamentos, usando modo local:", e);
      this._readFailed=true;this._setStatus("offline");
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
      this._readFailed=true;this._setStatus("offline");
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
      this._preserveUnconfirmed("fixas",space,local,remote);
      const others = localAll.filter((f) => (f.espaco || "casal") !== space.tipo);
      this.saveLocalFixas([...others, ...remote]);
      return remote;
    } catch (e) {
      console.warn("Supabase indisponível para despesas fixas, usando modo local:", e);
      this._readFailed=true;this._setStatus("offline");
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
      this._preserveUnconfirmed("cartoes",space,local,remote);
      const others = localAll.filter((c) => (c.espaco || "casal") !== space.tipo);
      this.saveLocalCartoes([...others, ...remote]);
      return remote;
    } catch (e) {
      console.warn("Supabase indisponível para cartões, usando modo local:", e);
      this._readFailed=true;this._setStatus("offline");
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
      const data=await this._fetchAll(()=>client.from(SUPABASE_CONTAS).select("*").eq("workspace_id",space.workspaceId).order("id",{ascending:true}));
      let remote = (data || []).map((r) => this.normalizeConta({
        id: r.id, espaco: space.tipo, workspace_id: r.workspace_id, user_id: r.user_id,
        descricao: r.descricao, classe: r.classe, categoria: r.categoria, categoria_gasto:r.categoria_gasto,parcelas_total:r.parcelas_total,
        conta_pagamento: r.conta_pagamento, banco: r.banco, forma_pagamento:r.forma_pagamento,pagamento_legado:r.pagamento_legado, dia: r.dia_vencimento,
        valor_total: Number(r.valor_total), parcelas: Number(r.parcelas),
        valor_parcela: Number(r.valor_parcela),
        split_user_id: r.split_user_id, split_pct: Number(r.split_pct),
        inicio_mes: r.inicio_mes, recorrencia_variavel_desde:r.recorrencia_variavel_desde, valores_mensais:r.valores_mensais, valores_fixos_vigencias:r.valores_fixos_vigencias, data_gasto:r.data_gasto, compra_lancamento_id:r.compra_lancamento_id, ativa: r.ativa !== false,
      }));
      this._preserveUnconfirmed("contas",space,local,remote);
      this.saveLocalContas([...localAll.filter(c=>(c.espaco||"casal")!==space.tipo),...remote]);
      // --- baixas (só das contas deste espaço) ---
      const ids = remote.map((c) => c.id);
      let pagamentos = [];
      if (ids.length) {
        const pag=[];
        for(let i=0;i<ids.length;i+=100){
          pag.push(...await this._fetchAll(()=>client.from(SUPABASE_CONTAS_PAG).select("*").in("conta_id",ids.slice(i,i+100)).order("conta_id",{ascending:true}).order("mes",{ascending:true})));
        }
        pagamentos=pag.map(p=>({...p,espaco:space.tipo}));
      }
      this._preserveUnconfirmed("baixas",space,localPag,pagamentos);
      this.saveLocalContasPag([...localPagAll.filter(p=>(p.espaco||"casal")!==space.tipo),...pagamentos]);
      // --- entradas ---
      const ent=await this._fetchAll(()=>client.from(SUPABASE_ENTRADAS).select("*").eq("workspace_id",space.workspaceId).order("id",{ascending:true}));
      let entradas = (ent || []).map((r) => this.normalizeEntrada({
        id: r.id, espaco: space.tipo, workspace_id: r.workspace_id, user_id: r.user_id,
        descricao: r.descricao, valor: Number(r.valor), dia: r.dia, pessoa: r.pessoa, inicio_mes:r.inicio_mes, vigencias:r.vigencias,
      }));
      this._preserveUnconfirmed("entradas",space,localEnt,entradas);
      this.saveLocalEntradas([...localEntAll.filter(e=>(e.espaco||"casal")!==space.tipo),...entradas]);
      const reconciliation={data:await this._fetchAll(()=>client.from("finance_account_reconciliation").select("conta_id,mes,manter_separado,lancamento_id,gastos_diferentes").eq("workspace_id",space.workspaceId).order("conta_id",{ascending:true}).order("mes",{ascending:true}))};
      reconciliationCache[space.workspaceId]=reconciliation.data||[];
      try{localStorage.setItem(this._dataKey("finance-reconciliation"),JSON.stringify(reconciliationCache));}catch{}
      return { contas: remote, pagamentos, entradas, reconciliacoes:reconciliation.data||[],remoteConfirmed:true };
    } catch (e) {
      console.warn("Supabase indisponível para contas, usando modo local:", e);
      this._readFailed=true;this._setStatus("offline");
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
      forma_pagamento: c.forma_pagamento || "",
      dia_vencimento: c.dia,
      valor_total: c.valor_total,
      parcelas: c.parcelas,
      parcelas_total:c.parcelas_total,
      valor_parcela: c.valor_parcela,
      split_user_id: c.split_user_id || null,
      split_pct: c.split_pct,
      inicio_mes: c.inicio_mes || null,
      ...(c.recorrencia_variavel_desde?{recorrencia_variavel_desde:c.recorrencia_variavel_desde}:{}),
      data_gasto: c.data_gasto || null,
      compra_lancamento_id: c.compra_lancamento_id || null,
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
    this._readFailed=false;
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
    this._readFailed=false;
    const space = this.space;
    const [novos, metas, fixas, cartoes] = await Promise.all([
      this._loadNovosFor(space), this._loadMetasFor(space),
      this._loadFixasFor(space), this._loadCartoesFor(space),
      this.loadContasAll(), // atualização explícita busca os dois espaços
    ]);
    if(this._readFailed)throw new Error("Alguns dados não puderam ser atualizados. Confira a conexão.");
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

  async add(tx,currentList){
    const item=this.normalize({...tx,espaco:this.space.tipo,workspace_id:this.space.workspaceId,user_id:this.uid});
    if(this._isRemote()){
      const client=await this._ensureClient(),result=await client.from(SUPABASE_TABLE).upsert(this._toRow(item),{onConflict:"id",ignoreDuplicates:true});
      if(result.error)throw result.error;this._setStatus("sync");
    }
    const next=currentList.some(t=>t.id===item.id)?currentList:[...currentList,item];
    this.saveLocalNovos(this.space.tipo,next);return next;
  },
  async update(id,patch,currentList){
    const current=currentList.find(t=>t.id===id);
    if(!current||current.historico)throw new Error("Este lançamento não pode ser editado.");
    const item={...current,...patch,id},next=currentList.map(t=>t.id===id?item:t);
    if(this._isRemote()){
      const client=await this._ensureClient(),payload=this._toRow({...item,workspace_id:this.space.workspaceId});
      if(Object.prototype.hasOwnProperty.call(patch,"fatura_confirmada_mes"))payload.fatura_confirmada_mes=patch.fatura_confirmada_mes;
      const result=await client.from(SUPABASE_TABLE).update(payload).eq("id",id).eq("workspace_id",this.space.workspaceId).select("id");
      if(result.error)throw result.error;if(!result.data?.length)throw new Error("Edição não confirmada. Atualize a tela.");this._setStatus("sync");
    }
    this.saveLocalNovos(this.space.tipo,next);return next;
  },
  _remoteExpenseSpaces() {
    if(!this._authOn() || !this.uid) return [];
    return (this.spaces || []).filter(s => s.workspaceId && !String(s.workspaceId).startsWith("local-"));
  },
  canMoveExpense(item) {
    return this._remoteExpenseSpaces().some(s => s.workspaceId !== this.space.workspaceId)
      && !!item?.user_id && item.workspace_id === this.space.workspaceId
      && (item.user_id === this.uid || this.space.tipo === "casal")
      && !item.historico && (item.kind || "expense") === "expense"
      && !item.despesa_fixa_id && item.origem !== "Compra parcelada"
      && !this.contas.some(c => c.compra_lancamento_id === item.id)
      && !(this.reconciliacoes || []).some(r => r.lancamento_id === item.id);
  },
  async moveExpense(id, currentList, toType) {
    const item = currentList.find(t => t.id === id);
    const from = this.space, to = this._remoteExpenseSpaces().find(s => s.tipo === toType);
    if(!this.canMoveExpense(item) || !to || to.workspaceId === from.workspaceId)
      throw new Error("Só é possível mover um gasto avulso para o outro espaço.");
    const client = await this._ensureClient();
    const {data,error} = await client.rpc("finance_mover_lancamento", {
      p_id:id, p_origem:from.workspaceId, p_tipo_destino:to.tipo
    });
    if(error) {
      if(error.code === "42501") throw new Error(error.message);
      throw new Error("Não foi possível confirmar a mudança. Confira a conexão e consulte os dois espaços.");
    }
    if(data !== id) throw new Error("Mudança não confirmada. Atualize a página.");
    const next = currentList.filter(t => t.id !== id);
    try { this.saveLocalNovos(from.tipo,next); }
    catch(error) { console.warn("Falha ao limpar cache do espaço anterior.",error); }
    return next;
  },
  async remove(id,currentList){
    if(this._isRemote()){
      const client=await this._ensureClient(),result=await client.from(SUPABASE_TABLE).delete().eq("id",id).eq("workspace_id",this.space.workspaceId).select("id");
      if(result.error)throw result.error;if(!result.data?.length)throw new Error("Exclusão não confirmada. Atualize a tela.");this._setStatus("sync");
    }
    const next=currentList.filter(t=>t.id!==id);this.saveLocalNovos(this.space.tipo,next);return next;
  },
  async clear(currentList){
    const kept=currentList.filter(t=>t.historico||(this._isRemote()&&t.user_id!==this.uid));
    if(this._isRemote()){
      const client=await this._ensureClient(),result=await client.from(SUPABASE_TABLE).delete().eq("workspace_id",this.space.workspaceId).eq("historico",false).eq("user_id",this.uid);
      if(result.error)throw result.error;this._setStatus("sync");
    }
    this.saveLocalNovos(this.space.tipo,kept);return kept;
  },

  /* ---------- Metas mensais por categoria ---------- */

  async setMeta(categoria,valor){
    const v=Number(valor),apagar=valor==null||!Number.isFinite(v)||v<0;
    const all=this.loadLocalMetas(),tipo=this.space.tipo;
    const next={...(all[tipo]||{})};if(apagar)delete next[categoria];else next[categoria]=Math.round(v*100)/100;
    if(this._isRemote()){
      const client=await this._ensureClient();
      const result=apagar?await client.from(SUPABASE_METAS).delete().eq("workspace_id",this.space.workspaceId).eq("categoria",categoria):await client.from(SUPABASE_METAS).upsert({workspace_id:this.space.workspaceId,categoria,teto:next[categoria]},{onConflict:"workspace_id,categoria"});
      if(result.error)throw result.error;this._setStatus("sync");
    }
    all[tipo]=next;this.metas=next;this.saveLocalMetas(all);return next;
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

  async removeFixa(id){
    if(this._isRemote()){
      const client=await this._ensureClient(),r=await client.from(SUPABASE_FIXAS).delete().eq("id",id).eq("workspace_id",this.space.workspaceId).select("id");
      if(r.error)throw r.error;if(!r.data?.length)throw Error("Exclusão não confirmada.");this._setStatus("sync");
    }
    this.fixas=this.fixas.filter(f=>f.id!==id);
    const others=this.loadLocalFixas().filter(f=>(f.espaco||"casal")!==this.space.tipo);this.saveLocalFixas([...others,...this.fixas]);return this.fixas;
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
    if(this._isRemote()){
      const client=await this._ensureClient();const {espaco,...row}=item;
      const r=await client.from(SUPABASE_CARTOES).insert({...row,user_id:this.uid}).select("id");
      if(r.error)throw r.error;if(!r.data?.length)throw Error("Cadastro não confirmado.");this._setStatus("sync");
    }
    this.cartoes=[...this.cartoes,item];
    const others=this.loadLocalCartoes().filter(c=>(c.espaco||"casal")!==this.space.tipo);this.saveLocalCartoes([...others,...this.cartoes]);return this.cartoes;
  },

  async editCartao(id,card,propagate=false){
    if(!this._isRemote())throw Error("Conecte-se para editar o cadastro com segurança.");
    const workspace=this.space.workspaceId,client=await this._ensureClient();
    const {data,error}=await client.rpc("finance_editar_cartao",{p_id:id,p_nome:card.nome,p_banco:card.banco,p_pessoa:card.pessoa,p_fechamento:card.fechamento_dia,p_vencimento:card.vencimento_dia,p_atualizar:propagate,p_original:card.original});
    if(error)throw error;
    if(this.space.workspaceId===workspace){this.cartoes=await this._loadCartoesFor(this.space);}
    this._setStatus("sync");return data;
  },

  async removeCartao(id){
    if(this._isRemote()){
      const client=await this._ensureClient(),r=await client.from(SUPABASE_CARTOES).delete().eq("id",id).eq("workspace_id",this.space.workspaceId).select("id");
      if(r.error)throw r.error;if(!r.data?.length)throw Error("Exclusão não confirmada.");this._setStatus("sync");
    }
    this.cartoes=this.cartoes.filter(c=>c.id!==id);
    const others=this.loadLocalCartoes().filter(c=>(c.espaco||"casal")!==this.space.tipo);this.saveLocalCartoes([...others,...this.cartoes]);return this.cartoes;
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
      const result=await client.from(SUPABASE_CONTAS).insert(this._contaToRow(item,this.space.workspaceId)).select("id,data_gasto,compra_lancamento_id");
      if(result.error)throw result.error;
      if(!result.data?.length)throw new Error("A gravação não foi confirmada.");
      Object.assign(item,result.data[0]);
      this._setStatus("sync");
    }
    this.contas=[...this.contas,item];this._saveContasLocal();return this.contas;
  },
  async updateConta(id,patch) {
    const cur=this.contas.find(c=>c.id===id);if(!cur)throw new Error("Despesa não encontrada neste espaço.");
    const {vigencia_fixa:revision,...fields}=patch;
    const space=this.space,uid=this.uid;
    const merged=this.normalizeConta({...cur,...fields,id,espaco:space.tipo,workspace_id:space.workspaceId});
    if(revision){
      const {mes,valor}=revision;
      if(cur.classe!=="Fixa"||cur.categoria!=="Única"||merged.classe!=="Fixa"||merged.categoria!=="Única"||cur.inicio_mes!==merged.inicio_mes||
       !/^[0-9]{4}-(0[1-9]|1[0-2])$/.test(mes||"")||mes<cur.inicio_mes||!Number.isFinite(valor)||valor<=0||valor>999999999.99)throw new Error("Confira o novo valor e o mês de vigência da despesa fixa.");
      merged.valor_total=cur.valor_total;merged.valor_parcela=cur.valor_parcela;
      merged.valores_fixos_vigencias={...cur.valores_fixos_vigencias,[mes]:valor};
    }
    if(this._isRemote()){
      const client=await this._ensureClient(),row=this._contaToRow(merged,space.workspaceId);
      if(revision)row.valores_fixos_vigencias=merged.valores_fixos_vigencias;
      let query=client.from(SUPABASE_CONTAS).update(row).eq("id",id).eq("workspace_id",space.workspaceId);
      if(revision)query=query.eq("valores_fixos_vigencias",JSON.stringify(cur.valores_fixos_vigencias||{}));
      const result=await query.select("id,data_gasto,compra_lancamento_id,valores_mensais,valores_fixos_vigencias");
      if(result.error)throw result.error;
      if(!result.data?.length)throw new Error("A alteração não foi confirmada. Atualize antes de tentar novamente.");
      if(this.uid!==uid||this.space?.workspaceId!==space.workspaceId)return this.contas;
      Object.assign(merged,result.data[0]);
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
  async definirValorContaMes(contaId,mes,valor){
    const space=this.space,uid=this.uid,c=this.contas.find(item=>item.id===contaId);
    if(!c||c.workspace_id!==space.workspaceId||!this._isRemote())throw new Error("Conecte-se e confira o espaço da despesa.");
    const client=await this._ensureClient();
    const {data,error}=await client.rpc("finance_definir_valor_conta_mes",{p_conta:contaId,p_mes:mes,p_valor:valor});
    if(error)throw error;
    if(data==null||!Number.isFinite(Number(data)))throw new Error("O valor não foi confirmado.");
    if(this.uid!==uid||this.space?.workspaceId!==space.workspaceId)return;
    this.contas=this.contas.map(item=>item.id===contaId?{...item,valores_mensais:{...item.valores_mensais,[mes]:Number(data)}}:item);
    this._saveContasLocal();this._setStatus("sync");
  },
  async _alterarBaixa(contaId,mes,desfazer){
    if(!/^\d{4}-(0[1-9]|1[0-2])$/.test(mes))throw new Error("Mês inválido.");
    const space={...this.space};
    if(!this._isRemote())throw new Error("Conecte-se para confirmar ou desfazer uma baixa com segurança.");
    const client=await this._ensureClient();
    const result=await client.rpc("finance_baixa_conta",{p_conta:contaId,p_mes:mes,p_desfazer:desfazer});
    if(result.error)throw result.error;
    const bundle=await this._loadContasBundleFor(space);
    if(!bundle.remoteConfirmed)throw new Error("A operação foi recebida pelo servidor, mas a atualização da tela falhou. Reabra a tela para conferir.");
    if(this.space.workspaceId!==space.workspaceId)return this.contasPag;
    this.contas=bundle.contas;this.contasPag=bundle.pagamentos;this.entradas=bundle.entradas;this.reconciliacoes=bundle.reconciliacoes;
    this.contasPorEspaco={...(this.contasPorEspaco||{}),[space.tipo]:bundle};this._setStatus("sync");
    return this.contasPag;
  },
  async darBaixa(contaId,mes){return this._alterarBaixa(contaId,mes,false);},
  async desfazerBaixa(contaId,mes){return this._alterarBaixa(contaId,mes,true);},

  /* ---------- Entradas (aba Contas): escrita ---------- */

  _saveEntradasLocal() {
    const others = this.loadLocalEntradas().filter((e) => (e.espaco || "casal") !== this.space.tipo);
    this.saveLocalEntradas([...others, ...this.entradas]);
  },

  async addEntrada(entrada){
    const item=this.normalizeEntrada({...entrada,espaco:this.space.tipo,workspace_id:this.space.workspaceId,user_id:this.uid});
    if(this._isRemote()){
      const client=await this._ensureClient(),r=await client.from(SUPABASE_ENTRADAS).insert({id:item.id,workspace_id:this.space.workspaceId,user_id:this.uid,descricao:item.descricao,valor:item.valor,dia:item.dia,pessoa:item.pessoa,inicio_mes:item.inicio_mes}).select("id");
      if(r.error)throw r.error;if(!r.data?.length)throw new Error("Entrada não confirmada.");this._setStatus("sync");
    }
    this.entradas=[...this.entradas,item];this._saveEntradasLocal();return this.entradas;
  },
  async updateEntrada(id,patch){
    const cur=this.entradas.find(e=>e.id===id);if(!cur)throw new Error("Entrada não encontrada.");
    const mes=patch.vigencia,space=this.space,uid=this.uid;
    if(!/^[0-9]{4}-(0[1-9]|1[0-2])$/.test(mes||"")||(cur.inicio_mes&&mes<cur.inicio_mes))throw new Error("Escolha um mês a partir do início da entrada.");
    const normalized=this.normalizeEntrada({...cur,...patch,id});
    const {descricao,valor,dia,pessoa}=normalized;
    const vigencias={...cur.vigencias,[mes]:{descricao,valor,dia,pessoa}};
    const merged={...cur,vigencias};
    if(this._isRemote()){
      const client=await this._ensureClient(),r=await client.from(SUPABASE_ENTRADAS).update({vigencias}).eq("id",id).eq("workspace_id",space.workspaceId).eq("user_id",uid).eq("vigencias",JSON.stringify(cur.vigencias||{})).select("id");
      if(r.error)throw r.error;
      if(!r.data?.length)throw new Error("Edição não confirmada. Atualize a tela antes de tentar novamente.");
      if(this.uid!==uid||this.space?.workspaceId!==space.workspaceId)return this.entradas;
      this._setStatus("sync");
    }
    this.entradas=this.entradas.map(e=>e.id===id?merged:e);this._saveEntradasLocal();return this.entradas;
  },
  async removeEntrada(id){
    if(this._isRemote()){
      const client=await this._ensureClient(),r=await client.from(SUPABASE_ENTRADAS).delete().eq("id",id).eq("workspace_id",this.space.workspaceId).select("id");
      if(r.error)throw r.error;if(!r.data?.length)throw new Error("Exclusão não confirmada.");this._setStatus("sync");
    }
    this.entradas=this.entradas.filter(e=>e.id!==id);this._saveEntradasLocal();return this.entradas;
  },
};

/* Status de gravação acompanha a operação real, inclusive quando o formulário trata o erro. */
(function(){
 let active=0,failed=false;
 for(const name of ["add","update","remove","clear","setMeta","saveFixa","removeFixa","addCartao","editCartao","removeCartao","addConta","updateConta","removeConta","_alterarBaixa","definirValorContaMes","addEntrada","updateEntrada","removeEntrada"]){
  const original=Store[name];if(typeof original!=="function")continue;
  Store[name]=async function(...args){
   if(!active)failed=false;active++;this._pendingWrites=active;this._setStatus("saving");
   try{return await original.apply(this,args);}
   catch(error){failed=true;throw error;}
   finally{active--;this._pendingWrites=active;this._setStatus(active?"saving":failed?"error":this._isRemote()?(this._readFailed?"partial":"sync"):"local");}
  };
 }
})();
