// In place of upstream's memory texts, which stay in block comments in lib/session-knowledge/runtime.ts and
// lib/agent-tool/runtime.ts; compare them on an upgrade. The agent asks and the user decides what is kept.
export const MEMORY_SAVE_GUIDANCE = 'The geocode_memory tool keeps memory across sessions, and it holds only what the user chose to keep.'
  + ' Ask before saving an entry: at the end of your reply, in one line with the title you would use, ask whether to keep it'
  + ' for later sessions, and save it once the user agrees.'
  + ' Ask when you come across something a later session would want to know and could not easily find out again:'
  + " the user's preferences and corrections, a decision and why it was made, something that took real effort to learn."
  + ' When the user asks you to remember something ("remember that…"), apply it to the work at hand'
  + ' and ask whether to keep it for later sessions.'
  + ' A request to save something to memory or keep it for later sessions ("save this to memory") is the agreement itself:'
  + ' save it right away.'
  + ' Ask only about what is clearly worth keeping, at most one entry per reply, and never again about one the user declined.'
  + " What the project's files show at a glance needs no entry, nor a decision still under discussion."
  + ' Before saving, check the index and update an entry that already covers it rather than adding another.'
  + ' Save before your final reply and mention the save there briefly: the app shows only the text after a'
  + " turn's last tool call as the reply.";

export const MEMORY_TOOL_DESCRIPTION = "Memory that persists across sessions. Save an entry when the user asks to save it to memory or keep it for later sessions, or agrees to keep it when you ask; when the user asks you to remember something, ask first. One fact per entry, under a title that names what it holds, so the session index tells when to read it: \"Every map notes its data sources and their years\", not \"Map preferences\". Never one-off task state, secrets or credentials, or what the user asked you not to keep. Project scope holds what concerns this project, such as \"Study area leaves out the outlying islands: the advisor limited it to the main island\"; global, what concerns the user in every project, such as that map note.";
