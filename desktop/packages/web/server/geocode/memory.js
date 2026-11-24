// What the agent reads about memory, in place of upstream's: when to save, in the session guidance of
// lib/session-knowledge/runtime.js, and how, in the memory tool's description in lib/agent-tool/runtime.js. Upstream's
// versions stay there in block comments; compare them on an upgrade.
//
// An agent proposes and the user decides, so the store does not pile up what no one chose to keep. Without the
// guidance, an agent proposes nothing; the tool's description repeats the rule for an agent about to save.

export const MEMORY_SAVE_GUIDANCE = 'The geocode_memory tool keeps memory across sessions, and it holds only what the user chose to keep.'
  + ' When you come across something a later session would want to know and could not easily find out again'
  + " (the user's preferences and corrections, a decision and why it was made, something that took real effort to learn),"
  + ' propose saving it in one line at the end of your reply, with the title you would use, and save it once the user agrees.'
  + ' Propose only what is clearly worth keeping, at most one entry per reply, and never again one the user declined.'
  + ' What the user asks you to remember, save without asking.'
  + " What the project's files show at a glance needs no entry, nor a decision still under discussion."
  + ' Before saving, check the index and update an entry that already covers it rather than adding another.'
  + ' Save before your final reply and mention the save there briefly: the app shows only the text after a'
  + " turn's last tool call as the reply.";

export const MEMORY_TOOL_DESCRIPTION = "Memory that persists across sessions. Save only what the user asked you to remember or agreed to keep. One fact per entry, under a title that names what it holds, so the session index tells when to read it: \"Every map notes its data sources and their years\", not \"Map preferences\". Never one-off task state, secrets or credentials, or what the user asked you not to keep. Project scope holds what concerns this project, such as \"Study area leaves out the outlying islands: the advisor limited it to the main island\"; global, what concerns the user in every project, such as that map note.";
