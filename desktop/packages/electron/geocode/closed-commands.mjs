// Commands for other hosts, SSH, dev-server tunnels, isolated spaces, LAN addresses and OpenChamber updates.
export const CLOSED_COMMANDS = new Set([
  'desktop_hosts_set',
  'desktop_host_probe',
  'desktop_host_update_server',
  'desktop_switch_to_local',
  'desktop_remote_password_login',
  'desktop_new_window_for_host',
  'desktop_new_window_at_url',
  'desktop_dev_tunnel_open',
  'desktop_dev_tunnel_close',
  'desktop_relay_dev_tunnel_close_all',
  'desktop_space_preview_prepare',
  'desktop_get_lan_address',
  'desktop_check_for_updates',
  'desktop_download_and_install_update',
  'desktop_get_update_channel',
  'desktop_set_update_channel',
  'desktop_get_auto_update',
  'desktop_set_auto_update',
  'desktop_queue_idle_update',
  'desktop_cancel_idle_update',
  // desktop_get_idle_update stays: every window reads it at start, and with the updater never started it only reports idle.
  'desktop_ssh_instances_get',
  'desktop_ssh_instances_set',
  'desktop_ssh_import_hosts',
  'desktop_ssh_connect',
  'desktop_ssh_disconnect',
  'desktop_ssh_status',
  'desktop_ssh_logs',
  'desktop_ssh_logs_clear',
  'desktop_open_in_app_over_ssh',
  // desktop_take_pending_extension_installs stays: the interface reads it at start, and with extension links refused in
  // handleDeepLinks it only reports none.
]);

export const assertDesktopCommandOpen = (command) => {
  if (CLOSED_COMMANDS.has(command)) {
    throw new Error(`${command} is not available in this app`);
  }
};
