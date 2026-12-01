import { api } from "../core/api.js";
import { clear, copyText, debounce, download, h, icon, relTime } from "../core/dom.js";
import { renderMarkdown } from "../core/markdown.js";
import { confirmDialog, openModal } from "../core/modal.js";
import { navigate } from "../core/nav.js";
import { addInsight, emit, on, removeInsight, set, setGame, setPersona, state } from "../core/store.js";
import { toast } from "../core/toast.js";
import { PERSONAS, personaById } from "../data/personas.js";
import { gameOf } from "../features/knowledge.js";
import { buildSystemPrompt, quickPrompts, slashCommands, suggestFollowUps } from "../features/prompts.js";
import { friendlyModelError } from "../features/ollama.js";
import { card, emptyState, tag } from "../ui/kit.js";

export const meta = {
  id: "coach",
  title: "Coach",
  sub: "Live coaching, loadouts, matchups and plans",
  icon: "coach",
  key: "3",
};

export async function mount(root, options = {}) {
  const cleanups = [];
  let session = newSession();
  let sideSessions = [];
  let streaming = false;
  let controller = null;
  let stoppedByUser = false;
  let slash = { visible: false, items: [], index: 0 };
  let searchValue = "";

  // ------------------------------------------------------------------ DOM
  const sessionList = h("div", { class: "session-list" });
  const searchInput = h("input", {
    class: "input",
    type: "search",
    placeholder: "Search sessions…",
    "aria-label": "Search sessions",
    oninput: debounce((event) => {
      searchValue = event.target.value.trim();
      refreshSessionList();
    }, 180),
  });

  const side = h(
    "aside",
    { class: "coach-side" },
    h(
      "div",
      { class: "coach-side-head" },
      h("span", { class: "card-title" }, icon("coach", 15), "Sessions"),
      h("div", { class: "spacer" }),
      h(
        "button",
        {
          class: "btn-icon",
          type: "button",
          title: "New session",
          "aria-label": "New session",
          onclick: () => startNewSession(),
        },
        icon("plus", 16),
      ),
    ),
    h("div", { class: "session-search" }, searchInput),
    sessionList,
    h(
      "div",
      { class: "card-foot", style: "margin-top:auto" },
      h(
        "button",
        {
          class: "btn sm ghost block",
          type: "button",
          onclick: () => navigate("library"),
        },
        icon("library", 13),
        "Session library",
      ),
    ),
  );

  const chatTitle = h("div", { class: "card-title", style: "font-size:13.5px" }, "New session");
  const chatMetaRow = h("div", { class: "row", style: "gap:5px;margin-top:2px;flex-wrap:wrap" });
  const personaButton = h(
    "button",
    { class: "btn sm quiet", type: "button", title: "Change coach persona", onclick: openPersonaPicker },
    h("span", { class: "persona-avatar", style: "width:18px;height:18px;border-radius:5px;font-size:8px" }, "VX"),
    h("span", null, "Vex"),
    icon("chevronDown", 12),
  );
  const modelButton = h(
    "button",
    { class: "btn sm ghost", type: "button", title: "Switch model", onclick: openModelPicker },
    icon("cpu", 13),
    h("span", null, "model"),
  );
  const mobileToggle = h(
    "button",
    {
      class: "btn-icon coach-side-toggle",
      type: "button",
      title: "Toggle sessions",
      "aria-label": "Toggle sessions panel",
      onclick: () => side.classList.toggle("is-open"),
    },
    icon("list", 17),
  );

  const chatHead = h(
    "div",
    { class: "chat-head" },
    mobileToggle,
    h("div", { style: "min-width:0;flex:1" }, chatTitle, chatMetaRow),
    personaButton,
    modelButton,
    h(
      "button",
      {
        class: "btn-icon",
        type: "button",
        title: "Export this session",
        "aria-label": "Export this session",
        onclick: exportChat,
      },
      icon("download", 16),
    ),
    h(
      "button",
      {
        class: "btn-icon",
        type: "button",
        title: "New session",
        "aria-label": "New session",
        onclick: () => startNewSession(),
      },
      icon("plus", 17),
    ),
  );

  const chatScroll = h("div", { class: "chat-scroll", id: "chat-scroll" });

  const composer = h("textarea", {
    rows: "1",
    placeholder: "Ask your coach anything…  ( / for commands )",
    "aria-label": "Message your coach",
  });
  const sendButton = h(
    "button",
    {
      class: "btn primary",
      type: "button",
      title: "Send (Enter)",
      onclick: () => sendMessage(composer.value),
    },
    icon("arrowRight", 14),
    "Send",
  );
  const stopButton = h(
    "button",
    {
      class: "btn danger hidden",
      type: "button",
      onclick: () => stopStreaming(),
    },
    icon("pause", 14),
    "Stop",
  );
  const composerHint = h(
    "div",
    { class: "composer-hint" },
    h("span", null, "Enter to send"),
    h("span", { class: "dim" }, "·"),
    h("span", null, "Shift+Enter for a new line"),
    h("span", { class: "dim" }, "·"),
    h("span", null, "⌘K commands"),
  );
  const slashMenu = h("div", { class: "slash-menu hidden" });

  const composerBox = h(
    "div",
    { class: "composer-box" },
    composer,
    h("div", { class: "composer-bar" }, composerHint, h("div", { class: "composer-send" }, stopButton, sendButton)),
  );

  const composerWrap = h(
    "div",
    { class: "composer" },
    slashMenu,
    composerBox,
  );

  const chatMain = h(
    "section",
    { class: "chat-main" },
    chatHead,
    chatScroll,
    composerWrap,
  );

  const contextPanel = h("aside", { class: "coach-context context-panel" });
  const layout = h("div", { class: "coach-layout" }, side, chatMain, contextPanel);
  root.append(layout);

  // ------------------------------------------------------------- session
  function newSession() {
    return {
      id: "",
      title: "New session",
      game: state.game,
      persona: state.persona,
      model: state.settings?.model || "",
      messages: [],
      createdAt: new Date().toISOString(),
    };
  }

  function personaOfCurrent() {
    return personaById(session.persona || state.persona);
  }

  function sessionTitle(text, fallback = "New coaching session") {
    const clean = String(text || "").replace(/\s+/g, " ").trim() || fallback;
    return clean.length > 70 ? `${clean.slice(0, 69).trimEnd()}…` : clean;
  }

  function updateHeader() {
    chatTitle.textContent = session.title || "New session";
    clear(chatMetaRow);
    const game = gameOf(session.game);
    const meta = [tag(game.short.toUpperCase(), "accent"), tag(personaOfCurrent().name)];
    if (session.messages.length) {
      const turns = Math.ceil(session.messages.length / 2);
      meta.push(tag(`${turns} turn${turns === 1 ? "" : "s"}`));
    }
    chatMetaRow.append(...meta);
    const persona = personaOfCurrent();
    const avatar = personaButton.querySelector(".persona-avatar");
    avatar.textContent = persona.initials;
    avatar.style.background = persona.color;
    personaButton.querySelectorAll("span")[1].textContent = persona.name;
    clear(modelButton);
    const modelName = state.settings?.model || "no model";
    modelButton.append(icon("cpu", 13), h("span", null, modelName));
    modelButton.title = `Active model: ${modelName}`;
  }

  async function refreshSessionList() {
    try {
      const payload = await api.sessions({ q: searchValue, limit: 40 });
      sideSessions = payload.sessions || [];
      set({ sessions: sideSessions });
    } catch (error) {
      sideSessions = sideSessions.length ? sideSessions : state.sessions;
    }
    renderSessionList();
  }

  function renderSessionList() {
    clear(sessionList);
    if (!sideSessions.length) {
      sessionList.append(
        emptyState({
          iconName: "coach",
          title: searchValue ? "No matches" : "No sessions yet",
          text: searchValue ? "Try a different search." : "Your conversations will be saved here.",
          compact: true,
        }),
      );
      return;
    }
    let lastGroup = "";
    for (const entry of sideSessions) {
      const group = groupLabel(entry.updatedAt);
      if (group !== lastGroup) {
        lastGroup = group;
        sessionList.append(h("div", { class: "palette-group" }, group));
      }
      const active = entry.id === session.id;
      sessionList.append(
        h(
          "button",
          {
            class: `session-item ${active ? "is-active" : ""}`.trim(),
            type: "button",
            onclick: () => loadSession(entry.id),
          },
          h("div", { class: "session-item-title" }, entry.title),
          h(
            "div",
            { class: "session-item-meta" },
            entry.pinned ? icon("pin", 10) : null,
            h("span", null, entry.game === "minecraft" ? "Minecraft" : "Rivals"),
            h("span", { class: "dot" }),
            h("span", null, `${entry.messageCount} msg`),
            h("span", { class: "dot" }),
            h("span", null, relTime(entry.updatedAt)),
          ),
        ),
      );
    }
  }

  function groupLabel(iso) {
    const date = new Date(iso);
    const now = new Date();
    const start = new Date(now.getFullYear(), now.getMonth(), now.getDate());
    if (date >= start) return "Today";
    const yesterday = new Date(start);
    yesterday.setDate(yesterday.getDate() - 1);
    if (date >= yesterday) return "Yesterday";
    if (date >= new Date(start.getTime() - 7 * 86400000)) return "This week";
    return date.toLocaleDateString(undefined, { month: "long", year: "numeric" });
  }

  async function loadSession(id) {
    if (streaming) stopStreaming();
    try {
      const payload = await api.session(id);
      session = {
        ...payload.session,
        messages: payload.messages || [],
      };
      state.activeSessionId = session.id;
      if (session.game && session.game !== state.game) setGame(session.game);
      if (session.persona) setPersona(session.persona);
      updateHeader();
      renderMessages();
      renderContext();
      side.classList.remove("is-open");
      renderSessionList();
      scrollToBottom(true);
    } catch (error) {
      if (error.status === 404) {
        state.activeSessionId = "";
        session = newSession();
        updateHeader();
        renderMessages();
        renderContext();
        renderSessionList();
        await refreshSessionList();
        toast("That session is no longer saved. Starting a fresh one.", { kind: "info" });
        return;
      }
      toast(error.message, { kind: "bad" });
    }
  }

  function startNewSession() {
    if (streaming) {
      if (session.id) state.activeSessionId = session.id;
      toast("Stop the current answer before starting a new session.", { kind: "warn" });
      return;
    }
    session = newSession();
    state.activeSessionId = "";
    updateHeader();
    renderMessages();
    renderContext();
    renderSessionList();
    side.classList.remove("is-open");
    composer.value = "";
    resizeComposer();
    composer.focus();
    hideSlash();
  }

  // ------------------------------------------------------------- messages
  function renderMessages() {
    clear(chatScroll);
    if (!session.messages.length) {
      chatScroll.append(renderEmptyChat());
      return;
    }
    for (const message of session.messages) {
      chatScroll.append(messageNode(message));
    }
    scrollToBottom(true);
  }

  function renderEmptyChat() {
    const persona = personaOfCurrent();
    const game = gameOf(session.game);
    const wrapper = h(
      "div",
      { class: "chat-empty" },
      h(
        "div",
        { class: "empty-art", style: `color:${persona.color};border-color:${persona.color}44;background:${persona.color}14` },
        h(
          "span",
          { class: "persona-avatar", style: `background:${persona.color};width:38px;height:38px;font-size:12px;border-radius:11px` },
          persona.initials,
        ),
      ),
      h("h2", null, `${persona.name} is on the deck`),
      h(
        "p",
        null,
        `${persona.role} · ${game.name}. ${persona.tagline} Ask for a loadout, a matchup plan, or a drill and the coach will keep ${
          state.metaNotes[session.game] ? "your meta notes" : "the game fundamentals"
        } in context.`,
      ),
      h(
        "div",
        { class: "quick-prompts" },
        ...quickPrompts(session.game).map((prompt) =>
          h(
            "button",
            { class: "chip", type: "button", onclick: () => sendMessage(prompt) },
            icon("sparkles", 12),
            prompt.length > 56 ? `${prompt.slice(0, 54)}…` : prompt,
          ),
        ),
      ),
      h(
        "p",
        { class: "tiny muted", style: "margin-top:16px;max-width:52ch" },
        "Everything is processed by your Ollama server. Your video never leaves this tab; prompts and extracted frames go only to the server you configured.",
      ),
    );
    return wrapper;
  }

  function messageNode(message, options = {}) {
    const isUser = message.role === "user";
    const persona = personaOfCurrent();
    const isError = Boolean(message.meta?.error);
    const wrapper = h("div", {
      class: `msg ${isUser ? "msg--user" : "msg--assistant"} ${isError ? "msg--error" : ""}`.trim(),
    });
    wrapper.dataset.role = message.role;

    const avatar = h(
      "div",
      {
        class: "msg-avatar",
        style: isUser ? "" : `color:${persona.color};border-color:${persona.color}55;background:${persona.color}18`,
      },
      isUser ? "YOU" : persona.initials,
    );

    const main = h("div", { class: "msg-main" });
    const metaRow = h(
      "div",
      { class: "msg-meta" },
      h("span", { class: "msg-name" }, isUser ? "You" : persona.name),
      message.model ? h("span", { class: "tag" }, message.model) : null,
      message.meta?.stopped ? h("span", { class: "tag warn" }, "stopped") : null,
      message.createdAt ? h("span", null, relTime(message.createdAt)) : null,
    );

    const body = h(
      "div",
      {
        class: "msg-body",
        style: isUser ? "" : `border-color:${persona.color}22`,
      },
    );
    const content = h("div", { class: "md" });
    if (isError) {
      content.append(
        h("div", { style: "color:#ffb3ba;font-weight:600;margin-bottom:4px" }, "The model hit a wall"),
        h("div", null, message.content),
      );
    } else {
      content.innerHTML = renderMarkdown(message.content || "");
    }
    body.append(content);

    const actions = h("div", { class: "msg-actions" });
    if (!isError && message.content) {
      actions.append(
        h(
          "button",
          {
            type: "button",
            title: "Copy message",
            onclick: async () => {
              const ok = await copyText(message.content);
              toast(ok ? "Copied to clipboard." : "Could not access the clipboard.", { kind: ok ? "good" : "warn" });
            },
          },
          icon("copy", 12),
          "Copy",
        ),
      );
    }
    if (!isUser && !options.streaming) {
      actions.append(
        h(
          "button",
          {
            type: "button",
            title: "Save this answer as an insight",
            onclick: () => saveInsight(message.content, session.game, message.model),
          },
          icon("star", 12),
          "Save insight",
        ),
      );
      actions.append(
        h(
          "button",
          {
            type: "button",
            title: "Regenerate this answer",
            onclick: () => regenerate(),
          },
          icon("refresh", 12),
          "Retry",
        ),
      );
    }
    if (!isUser && isError) {
      actions.append(
        h(
          "button",
          {
            type: "button",
            onclick: () => regenerate(),
          },
          icon("repeat", 12),
          "Try again",
        ),
      );
    }

    main.append(metaRow, body, actions);
    wrapper.append(avatar, main);
    return wrapper;
  }

  function scrollToBottom(force = false) {
    const nearBottom =
      chatScroll.scrollHeight - chatScroll.scrollTop - chatScroll.clientHeight < 180;
    if (force || nearBottom) {
      chatScroll.scrollTop = chatScroll.scrollHeight;
    }
  }

  // ---------------------------------------------------------------- send
  async function ensureSession(title) {
    if (session.id) return;
    const created = await api.createSession({
      game: session.game,
      persona: session.persona,
      model: state.settings?.model || "",
      title: sessionTitle(title),
    });
    session.id = created.session.id;
    session.createdAt = created.session.createdAt;
    session.title = created.session.title;
    state.activeSessionId = session.id;
    await refreshSessionList();
    updateHeader();
    renderContext();
  }

  async function sendMessage(text, options = {}) {
    const content = String(text || "").trim();
    if (streaming) {
      toast("The coach is still answering. Stop it or wait for it to finish.", { kind: "warn" });
      return;
    }
    if (!content) return;
    if (!state.settings?.model) {
      toast("Pick a model first — open Settings → Models.", { kind: "warn" });
      openModelPicker();
      return;
    }
    if (!state.models.length) {
      toast("No Ollama models found. Check Settings → Connection.", { kind: "warn" });
      return;
    }

    hideSlash();
    if (!options.regenerate) {
      const message = {
        role: "user",
        content,
        createdAt: new Date().toISOString(),
        meta: {},
      };
      session.messages.push(message);
      if (chatScroll.querySelector(".chat-empty")) chatScroll.textContent = "";
      chatScroll.append(messageNode(message));
      scrollToBottom(true);
      composer.value = "";
      resizeComposer();
      try {
        await ensureSession(content);
        await api.addMessage(session.id, { role: "user", content, meta: {} });
      } catch (error) {
        toast(error.message, { kind: "bad" });
      }
      updateHeader();
    }
    await runAssistant();
  }

  async function runAssistant() {
    if (streaming) return;
    const model = state.settings?.model;
    if (!model) {
      toast("Pick a model in Settings first.", { kind: "warn" });
      return;
    }
    if (!session.id) {
      try {
        await ensureSession(session.messages[0]?.content || "New coaching session");
      } catch (error) {
        toast(error.message, { kind: "bad" });
        return;
      }
    }

    streaming = true;
    stoppedByUser = false;
    controller = new AbortController();
    set({ streaming: true });
    updateComposerState();

    const persona = personaOfCurrent();
    const systemPrompt = buildSystemPrompt({
      gameId: session.game,
      personaId: session.persona,
      metaNotes: state.metaNotes[session.game] || "",
      mode: "coach",
    });
    const history = session.messages
      .filter((message) => message.role === "user" || message.role === "assistant")
      .filter((message) => !message.meta?.error)
      .slice(-24)
      .map((message) => ({ role: message.role, content: message.content }));
    const messages = [{ role: "system", content: systemPrompt }, ...history];

    const started = performance.now();
    let text = "";
    let chunks = 0;
    let doneMeta = null;
    let renderQueued = false;

    const wrapper = h("div", { class: "msg msg--assistant" });
    const avatar = h(
      "div",
      {
        class: "msg-avatar",
        style: `color:${persona.color};border-color:${persona.color}55;background:${persona.color}18`,
      },
      persona.initials,
    );
    const contentEl = h("div", { class: "md" });
    const caret = h("span", { class: "typing-caret" });
    const note = h(
      "div",
      { class: "stream-note" },
      h("span", { class: "spin" }),
      h("span", null, "thinking…"),
    );
    const followUpsHost = h("div", { class: "follow-ups-host" });
    const body = h("div", { class: "msg-body", style: `border-color:${persona.color}22` }, contentEl, caret);
    const main = h(
      "div",
      { class: "msg-main" },
      h(
        "div",
        { class: "msg-meta" },
        h("span", { class: "msg-name" }, persona.name),
        h("span", { class: "tag" }, model),
        h("span", { class: "tag live" }, "live"),
      ),
      body,
      note,
      followUpsHost,
    );
    wrapper.append(avatar, main);
    if (chatScroll.querySelector(".chat-empty")) chatScroll.textContent = "";
    chatScroll.append(wrapper);
    scrollToBottom(true);

    const question = session.messages
      .filter((message) => message.role === "user")
      .slice(-1)[0]?.content || "";

    const paint = () => {
      if (renderQueued) return;
      renderQueued = true;
      requestAnimationFrame(() => {
        renderQueued = false;
        contentEl.innerHTML = renderMarkdown(text);
        caret.remove();
        body.append(caret);
        scrollToBottom();
      });
    };

    const timer = setInterval(() => {
      if (!text) {
        note.querySelector("span:last-child").textContent = `thinking… ${Math.round((performance.now() - started) / 1000)}s`;
      }
    }, 600);

    try {
      await api.chat(
        {
          model,
          messages,
          options: {
            temperature: state.settings.temperature,
            num_ctx: state.settings.numCtx,
            num_predict: 1200,
          },
          keep_alive: state.settings.keepAlive,
        },
        {
          signal: controller.signal,
          onEvent: (event) => {
            const piece = event.message?.content;
            if (piece) {
              text += piece;
              chunks += 1;
              paint();
              note.querySelector("span:last-child").textContent = `streaming · ${chunks} chunks · ${Math.round(
                (performance.now() - started) / 1000,
              )}s`;
            }
            if (event.done) {
              doneMeta = {
                evalCount: event.eval_count,
                totalDuration: event.total_duration,
              };
            }
          },
        },
      );
      finishAssistant({ text, model, started, doneMeta, stopped: false, error: "", wrapper, body, caret, note, followUpsHost, question });
    } catch (error) {
      if (error.name === "AbortError" || stoppedByUser) {
        finishAssistant({
          text: text || "",
          model,
          started,
          doneMeta,
          stopped: true,
          error: "",
          wrapper,
          body,
          caret,
          note,
          followUpsHost,
          question,
        });
      } else {
        caret.remove();
        note.remove();
        wrapper.remove();
        const errorMessage = friendlyModelError(error);
        chatScroll.append(
          messageNode({
            role: "assistant",
            content: errorMessage,
            createdAt: new Date().toISOString(),
            meta: { error: true },
          }),
        );
        scrollToBottom(true);
        toast("The model call failed. Details are in the chat.", { kind: "bad" });
        if (text.trim()) {
          // Keep partial output visible inside the error bubble for context.
          const last = chatScroll.querySelector(".msg--error .md");
          if (last) {
            last.append(
              h("div", { class: "hint", style: "margin-top:8px" }, "Partial output before the error:"),
              h("div", { style: "opacity:.75;margin-top:4px;white-space:pre-wrap" }, text),
            );
          }
        }
      }
    } finally {
      clearInterval(timer);
      streaming = false;
      controller = null;
      stoppedByUser = false;
      set({ streaming: false });
      updateComposerState();
      refreshSessionList();
      renderContext();
    }
  }

  async function finishAssistant({ text, model, started, doneMeta, stopped, error, wrapper, body, caret, note, followUpsHost, question }) {
    caret.remove();
    note.remove();
    if (!text.trim()) {
      wrapper.remove();
      if (stopped) toast("Stopped before the model produced a reply.", { kind: "info" });
      return;
    }
    const meta = {
      durationMs: Math.round(performance.now() - started),
      tokens: doneMeta?.evalCount || null,
      stopped,
    };
    body.querySelector(".md").innerHTML = renderMarkdown(text);
    const metaRow = wrapper.querySelector(".msg-meta");
    metaRow.querySelector(".tag.live")?.remove();
    if (stopped) metaRow.append(h("span", { class: "tag warn" }, "stopped"));
    if (doneMeta?.evalCount) metaRow.append(h("span", { class: "tag" }, `${doneMeta.evalCount} tok`));

    const message = {
      role: "assistant",
      content: text,
      model,
      createdAt: new Date().toISOString(),
      meta,
    };
    session.messages.push(message);

    const actions = h("div", { class: "msg-actions" });
    actions.append(
      h(
        "button",
        {
          type: "button",
          onclick: async () => {
            const ok = await copyText(text);
            toast(ok ? "Copied." : "Clipboard unavailable.", { kind: ok ? "good" : "warn" });
          },
        },
        icon("copy", 12),
        "Copy",
      ),
      h(
        "button",
        { type: "button", onclick: () => regenerate() },
        icon("refresh", 12),
        "Retry",
      ),
    );
    wrapper.querySelector(".msg-main").append(actions);

    renderFollowUps(question, text, followUpsHost);

    try {
      if (session.id) {
        const saved = await api.addMessage(session.id, { role: "assistant", content: text, model, meta });
        if (saved?.message?.id !== undefined) message.id = saved.message.id;
        await refreshSessionList();
      }
    } catch (error) {
      toast("Answer shown, but it could not be saved: " + error.message, { kind: "warn" });
    }
    scrollToBottom();
    updateHeader();
  }

  async function regenerate() {
    if (streaming) return;
    const removedIds = [];
    while (session.messages.length && session.messages[session.messages.length - 1].role === "assistant") {
      const removed = session.messages.pop();
      if (removed?.id !== undefined) removedIds.push(removed.id);
    }
    const nodes = chatScroll.querySelectorAll(".msg");
    if (nodes.length) nodes[nodes.length - 1].remove();
    if (!session.messages.length) {
      renderMessages();
      return;
    }
    let deleteFailed = false;
    if (session.id && removedIds.length) {
      for (const messageId of removedIds) {
        try {
          await api.deleteMessage(session.id, messageId);
        } catch (error) {
          deleteFailed = true;
          break;
        }
      }
    }
    if (deleteFailed && session.id) {
      toast("Could not replace the old answer. Restoring the saved session.", { kind: "bad" });
      await loadSession(session.id);
      return;
    }
    await runAssistant();
  }

  function stopStreaming() {
    if (!controller) return;
    stoppedByUser = true;
    controller.abort();
  }

  function saveInsight(content, game, model) {
    const text = String(content || "").trim();
    if (!text) {
      toast("Nothing to save.", { kind: "warn" });
      return;
    }
    const entry = addInsight({
      text,
      game,
      persona: session.persona || state.persona,
      label: sessionTitle(session.messages.find((m) => m.role === "user")?.content || "Insight"),
    });
    if (entry) toast("Saved to your insights.", { kind: "good" });
  }

  function renderFollowUps(question, answer, host) {
    clear(host);
    const items = suggestFollowUps(question, answer, session.game);
    if (!items.length) return;
    host.append(
      h(
        "div",
        { class: "follow-ups" },
        h("span", { class: "follow-ups-label" }, icon("sparkles", 11), "Try next"),
        h(
          "div",
          { class: "follow-ups-chips" },
          ...items.map((prompt) =>
            h(
              "button",
              {
                class: "chip",
                type: "button",
                onclick: () => sendMessage(prompt),
              },
              prompt,
            ),
          ),
        ),
      ),
    );
  }

  function updateComposerState() {
    sendButton.classList.toggle("hidden", streaming);
    stopButton.classList.toggle("hidden", !streaming);
    sendButton.disabled = streaming;
    composer.disabled = false;
  }

  function resizeComposer() {
    composer.style.height = "auto";
    composer.style.height = `${Math.min(168, Math.max(42, composer.scrollHeight))}px`;
  }

  // ------------------------------------------------------------- composer
  function showSlash(query) {
    const commands = slashCommands(session.game).filter((command) =>
      command.cmd.startsWith(`/${query.toLowerCase()}`),
    );
    slash = { visible: commands.length > 0, items: commands, index: 0 };
    clear(slashMenu);
    if (!slash.visible) {
      slashMenu.classList.add("hidden");
      return;
    }
    commands.forEach((command, index) => {
      slashMenu.append(
        h(
          "button",
          {
            class: `slash-item ${index === 0 ? "is-on" : ""}`.trim(),
            type: "button",
            onmousedown: (event) => {
              event.preventDefault();
              chooseSlash(command);
            },
          },
          h("code", null, command.cmd),
          h("span", { style: "color:var(--text)" }, command.label),
          h("span", null, command.hint),
        ),
      );
    });
    slashMenu.classList.remove("hidden");
  }

  function hideSlash() {
    slash.visible = false;
    slashMenu.classList.add("hidden");
    slashMenu.textContent = "";
  }

  function chooseSlash(command) {
    composer.value = `${command.prompt("")}`;
    hideSlash();
    resizeComposer();
    composer.focus();
    composer.setSelectionRange(composer.value.length, composer.value.length);
  }

  function handleComposerInput() {
    resizeComposer();
    const value = composer.value;
    const match = /^\/([a-z]*)$/i.exec(value.trim());
    if (match) showSlash(match[1]);
    else hideSlash();
    updateSendHint();
  }

  function updateSendHint() {
    const length = composer.value.trim().length;
    const label = composerHint.querySelector("span:last-child");
    if (label) {
      label.textContent = length > 0 ? `${length} chars · ⌘K commands` : "⌘K commands";
    }
  }

  composer.addEventListener("input", handleComposerInput);
  composer.addEventListener("keydown", (event) => {
    if (event.key === "Enter" && !event.shiftKey) {
      if (slash.visible) {
        event.preventDefault();
        chooseSlash(slash.items[slash.index] || slash.items[0]);
        return;
      }
      event.preventDefault();
      sendMessage(composer.value);
      return;
    }
    if (event.key === "Escape" && slash.visible) {
      event.preventDefault();
      hideSlash();
      return;
    }
    if (slash.visible && (event.key === "ArrowDown" || event.key === "ArrowUp")) {
      event.preventDefault();
      slash.index =
        (slash.index + (event.key === "ArrowDown" ? 1 : -1) + slash.items.length) % slash.items.length;
      Array.from(slashMenu.children).forEach((node, index) => {
        node.classList.toggle("is-on", index === slash.index);
      });
      return;
    }
    if (event.key === "Tab" && slash.visible) {
      event.preventDefault();
      chooseSlash(slash.items[slash.index] || slash.items[0]);
    }
  });

  // -------------------------------------------------------------- persona
  function openPersonaPicker() {
    const body = h(
      "div",
      { class: "stack", style: "gap:8px" },
      ...PERSONAS.map((persona) =>
        h(
          "button",
          {
            class: `persona-card ${persona.id === session.persona ? "is-active" : ""}`.trim(),
            type: "button",
            onclick: () => {
              session.persona = persona.id;
              setPersona(persona.id);
              updateHeader();
              renderContext();
              renderSessionList();
              close();
              toast(`${persona.name} takes the deck.`, { kind: "good" });
            },
          },
          h("span", { class: "persona-avatar", style: `background:${persona.color}` }, persona.initials),
          h(
            "div",
            null,
            h("div", { class: "persona-name" }, `${persona.name} · ${persona.role}`),
            h("div", { class: "persona-tag" }, persona.tagline),
          ),
        ),
      ),
    );
    const modal = openModal({
      title: "Choose your coach",
      subtitle: "Personas change voice and emphasis, not the knowledge base.",
      content: body,
      width: "narrow",
    });
    const close = () => modal.close();
  }

  function openModelPicker() {
    const models = state.models;
    const body = h(
      "div",
      { class: "stack", style: "gap:6px" },
      models.length
        ? h(
            "div",
            { class: "stack", style: "gap:4px" },
            ...models.map((model) =>
              h(
                "button",
                {
                  class: `model-row`,
                  type: "button",
                  style:
                    model.name === state.settings?.model
                      ? "border-color:rgba(var(--accent-rgb),.35);background:rgba(var(--accent-rgb),.06);border-radius:9px;padding:10px"
                      : "padding:10px",
                  onclick: async () => {
                    try {
                      const { setActiveModel } = await import("../features/ollama.js");
                      await setActiveModel(model.name);
                      updateHeader();
                      renderContext();
                      close();
                      toast(`${model.name} is now active.`, { kind: "good" });
                    } catch (error) {
                      toast(error.message, { kind: "bad" });
                    }
                  },
                },
                h("div", { style: "min-width:0;flex:1" },
                  h("div", { class: "model-name" }, model.name),
                  h("div", { class: "model-meta" }, `${model.vision ? "Vision" : "Text"} · ${model.parameterSize || model.family || "local"}`),
                ),
                model.vision ? tag("vision", "vision") : tag("text"),
                model.name === state.settings?.model ? icon("check", 15) : null,
              ),
            ),
          )
        : emptyState({
            iconName: "cpu",
            title: "No models found",
            text: "Start Ollama and pull a model, then reopen this picker.",
            compact: true,
          }),
    );
    const modal = openModal({
      title: "Active model",
      subtitle: "Text and vision models both work here. Film analysis needs a vision model.",
      content: body,
      actions: [
        { label: "Open settings", variant: "quiet", onClick: (close) => { close(); navigate("settings"); } },
      ],
    });
    const close = () => modal.close();
  }

  // ------------------------------------------------------------- context
  function renderContext() {
    clear(contextPanel);
    const game = gameOf(session.game);
    const persona = personaOfCurrent();
    const gameCard = card({
      title: "Game context",
      iconName: "shield",
      body: h(
        "div",
        { class: "stack", style: "gap:9px" },
        h(
          "div",
          { class: "chips" },
          ...["rivals", "minecraft"].map((id) =>
            h(
              "button",
              {
                class: `chip ${state.game === id ? "is-on" : ""}`.trim(),
                type: "button",
                onclick: () => setGame(id),
              },
              id === "rivals" ? "Rivals" : "Minecraft",
            ),
          ),
        ),
        h("p", { class: "hint" }, game.brief.split(". ").slice(0, 2).join(". ") + "."),
        h(
          "button",
          {
            class: "btn sm ghost",
            type: "button",
            onclick: () => navigate("lab"),
          },
          icon("edit", 13),
          "Edit meta notes",
        ),
      ),
    });

    const personaCard = card({
      title: "Coach",
      iconName: "sparkles",
      body: h(
        "div",
        { class: "stack", style: "gap:8px" },
        h(
          "div",
          { class: "row" },
          h("span", { class: "persona-avatar", style: `background:${persona.color}` }, persona.initials),
          h(
            "div",
            null,
            h("div", { class: "persona-name" }, persona.name),
            h("div", { class: "persona-role" }, persona.role),
          ),
        ),
        h("p", { class: "hint" }, persona.tagline),
        h(
          "button",
          { class: "btn sm", type: "button", onclick: openPersonaPicker },
          icon("repeat", 13),
          "Switch persona",
        ),
      ),
    });

    const sessionCard = card({
      title: "This session",
      iconName: "message",
      body: h(
        "div",
        { class: "stack", style: "gap:8px" },
        metaRow("Game", game.name),
        metaRow("Model", state.settings?.model || "—"),
        metaRow("Messages", String(session.messages.length)),
        metaRow("Saved", session.id ? "yes" : "on first reply"),
        h(
          "div",
          { class: "row", style: "gap:5px;flex-wrap:wrap" },
          h(
            "button",
            { class: "btn sm quiet", type: "button", onclick: exportChat },
            icon("download", 13),
            "Export",
          ),
          session.id
            ? h(
                "button",
                { class: "btn sm danger", type: "button", onclick: deleteCurrentSession },
                icon("trash", 13),
                "Delete",
              )
            : null,
        ),
      ),
    });

    const shortcutsCard = card({
      title: "Workflow",
      iconName: "keyboard",
      body: h(
        "div",
        { class: "stack", style: "gap:6px" },
        shortcutRow(["⌘", "K"], "Command palette"),
        shortcutRow(["Enter"], "Send message"),
        shortcutRow(["Shift", "Enter"], "New line"),
        shortcutRow(["/"], "Slash commands"),
        shortcutRow(["⌥", "3"], "Film Room"),
      ),
    });

    const gameInsights = (state.insights || []).filter(
      (entry) => !entry.game || entry.game === session.game,
    );
    const insightsCard = card({
      title: "Insights",
      sub: gameInsights.length ? `${gameInsights.length} pinned` : "Pin an answer to keep",
      iconName: "star",
      body: gameInsights.length
        ? h(
            "div",
            { class: "insight-list" },
            ...gameInsights.slice(0, 4).map((entry) =>
              h(
                "div",
                { class: "insight-item" },
                h("div", { class: "insight-text" }, h("div", { class: "md", html: renderMarkdown(entry.text) })),
                h(
                  "button",
                  {
                    class: "btn-icon",
                    type: "button",
                    title: "Remove insight",
                    "aria-label": "Remove insight",
                    onclick: () => {
                      removeInsight(entry.id);
                      toast("Insight removed.", { kind: "info", timeout: 1800 });
                    },
                  },
                  icon("trash", 13),
                ),
              ),
            ),
          )
        : h("p", { class: "hint" }, "Press Save insight on any coach answer to pin it here and on the deck."),
    });

    contextPanel.append(gameCard, personaCard, sessionCard, insightsCard, shortcutsCard);
  }

  function metaRow(label, value) {
    return h(
      "div",
      { class: "kv" },
      h("span", null, label),
      h("b", null, value || "—"),
    );
  }

  function shortcutRow(keys, label) {
    return h(
      "div",
      { class: "shortcut" },
      h("span", null, label),
      h("span", { class: "sc-keys" }, ...keys.map((key) => h("kbd", null, key))),
    );
  }

  // --------------------------------------------------------------- actions
  async function deleteCurrentSession() {
    if (!session.id) {
      startNewSession();
      return;
    }
    const ok = await confirmDialog({
      title: "Delete this session?",
      message: "The conversation and its messages will be removed from this machine. Breakdowns are stored separately.",
      confirmLabel: "Delete session",
      danger: true,
    });
    if (!ok) return;
    try {
      await api.deleteSession(session.id);
      toast("Session deleted.", { kind: "good" });
      session = newSession();
      state.activeSessionId = "";
      await refreshSessionList();
      updateHeader();
      renderMessages();
      renderContext();
    } catch (error) {
      toast(error.message, { kind: "bad" });
    }
  }

  async function exportChat() {
    if (!session.messages.length) {
      toast("Nothing to export yet.", { kind: "warn" });
      return;
    }
    const persona = personaOfCurrent();
    const lines = [
      `# ${session.title}`,
      "",
      `**Game:** ${gameOf(session.game).name}  |  **Coach:** ${persona.name} (${persona.role})  |  **Model:** ${
        state.settings?.model || "unknown"
      }`,
      "",
    ];
    for (const message of session.messages) {
      if (message.meta?.error) continue;
      lines.push(`## ${message.role === "user" ? "You" : persona.name}`);
      lines.push("");
      lines.push(message.content);
      lines.push("");
    }
    download(`${(session.title || "session").replace(/[^\w-]+/g, "-").toLowerCase()}.md`, lines.join("\n"), "text/markdown");
    toast("Session exported as Markdown.", { kind: "good" });
  }

  // `state.pendingPrompt` is how other views hand work to the coach.
  function consumePending() {
    const pending = state.pendingPrompt;
    state.pendingPrompt = null;
    if (!pending) return;
    const text = typeof pending === "string" ? pending : pending.text;
    const send = typeof pending === "string" ? false : pending.send;
    if (!text) return;
    composer.value = text;
    resizeComposer();
    if (send) sendMessage(text);
    else composer.focus();
  }

  // ---------------------------------------------------------------- wiring
  function onKeyDown(event) {
    if ((event.metaKey || event.ctrlKey) && event.key.toLowerCase() === "k") return;
    if (event.key === "Escape") {
      if (side.classList.contains("is-open")) side.classList.remove("is-open");
    }
  }
  document.addEventListener("keydown", onKeyDown);

  cleanups.push(on("models", () => { updateHeader(); renderContext(); }));
  cleanups.push(on("settings", () => { updateHeader(); renderContext(); }));
  cleanups.push(on("insights", () => renderContext()));
  cleanups.push(on("meta", () => renderContext()));
  cleanups.push(
    on("game", (game) => {
      if (session.game === game) return;
      if (streaming) {
        setGame(session.game);
        toast("Stop the current answer before switching games.", { kind: "warn" });
        return;
      }
      if (session.messages.length) {
        startNewSession();
        toast(
          `New ${gameOf(game).name} session started. Your previous conversation is saved in the Library.`,
          { kind: "info", timeout: 5200 },
        );
        return;
      }
      session.game = game;
      updateHeader();
      renderContext();
      renderMessages();
    }),
  );
  cleanups.push(on("session:new", () => startNewSession()));
  cleanups.push(() => document.removeEventListener("keydown", onKeyDown));

  updateHeader();
  updateComposerState();
  renderContext();
  resizeComposer();
  renderSessionList();
  await refreshSessionList();

  const requested = options.param || state.activeSessionId;
  if (requested) {
    await loadSession(requested);
  } else {
    renderMessages();
  }
  consumePending();
  updateSendHint();
  if (window.matchMedia("(min-width: 961px)").matches) composer.focus();

  return () => {
    cleanups.forEach((fn) => fn());
    if (controller) controller.abort();
  };
}
