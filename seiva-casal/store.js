/* Seiva Casal — camada de dados (store.js)
 *
 * Uma única interface para os lançamentos novos, com dois modos:
 *
 *   1. SEM Supabase configurado (padrão): tudo fica no localStorage
 *      deste navegador (chave SEIVA_CASAL_NOVOS), como na v1.
 *   2. COM Supabase configurado (config.js com URL + anon key): os
 *      lançamentos novos vivem na tabela `lancamentos` do projeto
 *      Supabase e são lidos pelos dois celulares. O localStorage passa
 *      a ser só um cache/offline. Se a rede falhar ou a tabela ainda
 *      não existir, o app cai para o modo local e avisa no selo de
 *      sincronização — nada é perdido.
 *
 * A base histórica de lançamentos históricos NÃO passa por aqui: ela continua
 * embutida em data.js e nunca é enviada ao Supabase nem alterada.
 *
 * Migração automática: na primeira abertura com o Supabase configurado,
 * se a tabela estiver vazia e já houver lançamentos novos no
 * localStorage, eles são enviados ao Supabase uma única vez.
 */

const LS_KEY = "seiva-casal-novos-v1";
const SUPABASE_TABLE = "lancamentos";
const SUPABASE_CDN =
  "https://cdn.jsdelivr.net/npm/@supabase/supabase-js@2/dist/umd/supabase.min.js";

const Store = {
  // "local" = só neste aparelho · "sync" = sincronizado · "offline" = sem conexão (modo local)
  status: "local",
  configured: false,
  client: null,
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
      base: false,
    };
  },

  loadLocal() {
    try {
      const raw = localStorage.getItem(LS_KEY);
      const arr = raw ? JSON.parse(raw) : [];
      return Array.isArray(arr) ? arr.map((t) => this.normalize(t)) : [];
    } catch {
      return [];
    }
  },

  saveLocal(arr) {
    try {
      localStorage.setItem(LS_KEY, JSON.stringify(arr));
    } catch (e) {
      console.warn("Não foi possível salvar no localStorage", e);
    }
  },

  _toRow(tx) {
    return {
      id: tx.id,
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

  async init() {
    const cfg =
      typeof window !== "undefined" ? window.SEIVA_CONFIG || {} : {};
    this.configured = Boolean(cfg.SUPABASE_URL && cfg.SUPABASE_ANON_KEY);
    if (!this.configured) {
      this._setStatus("local");
      return this.loadLocal();
    }

    try {
      await this._loadClientScript();
      this.client = window.supabase.createClient(
        cfg.SUPABASE_URL,
        cfg.SUPABASE_ANON_KEY,
      );
      const { data, error } = await this.client
        .from(SUPABASE_TABLE)
        .select("*")
        .order("data", { ascending: true });
      if (error) throw error;

      const remote = (data || []).map((r) => this._fromRow(r));
      const local = this.loadLocal();

      if (remote.length === 0 && local.length > 0) {
        // Primeira sincronização: sobe o que já estava só neste aparelho.
        const { error: upErr } = await this.client
          .from(SUPABASE_TABLE)
          .insert(local.map((t) => this._toRow(t)));
        if (upErr) throw upErr;
        this.saveLocal(local);
        this._setStatus("sync");
        return local;
      }

      this.saveLocal(remote); // cache local para uso offline
      this._setStatus("sync");
      return remote;
    } catch (e) {
      console.warn("Supabase indisponível, usando modo local:", e);
      this._setStatus("offline");
      return this.loadLocal();
    }
  },

  async add(tx, currentList) {
    const item = this.normalize(tx);
    const next = [...currentList, item];
    if (this.configured && this.client) {
      try {
        const { error } = await this.client
          .from(SUPABASE_TABLE)
          .insert(this._toRow(item));
        if (error) throw error;
        this.saveLocal(next);
        this._setStatus("sync");
      } catch (e) {
        console.warn("Não foi possível sincronizar, salvo só neste aparelho:", e);
        this.saveLocal(next);
        this._setStatus("offline");
      }
    } else {
      this.saveLocal(next);
    }
    return next;
  },

  async remove(id, currentList) {
    const next = currentList.filter((t) => t.id !== id);
    if (this.configured && this.client) {
      try {
        const { error } = await this.client
          .from(SUPABASE_TABLE)
          .delete()
          .eq("id", id);
        if (error) throw error;
        this._setStatus("sync");
      } catch (e) {
        console.warn("Não foi possível apagar no Supabase, apagado só aqui:", e);
        this._setStatus("offline");
      }
    }
    this.saveLocal(next);
    return next;
  },

  async clear(currentList) {
    if (this.configured && this.client) {
      try {
        // Apaga todos os lançamentos novos (a base histórica não está no Supabase).
        const { error } = await this.client
          .from(SUPABASE_TABLE)
          .delete()
          .neq("id", "00000000-0000-0000-0000-000000000000");
        if (error) throw error;
        this._setStatus("sync");
      } catch (e) {
        console.warn("Não foi possível apagar no Supabase, apagado só aqui:", e);
        this._setStatus("offline");
      }
    }
    this.saveLocal([]);
    return [];
  },
};
