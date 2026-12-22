#!/bin/sh
# live.js on a screen of its own: X11 with a window manager and, for see-through windows, a compositor.
# Needs xvfb, openbox, picom, dbus-x11, xdotool and imagemagick.
set -eu
orca=$(readlink -f "$(command -v orca-ide)")
export ORCA="${orca%/resources/bin/orca-ide}/orca-ide" ELECTRON_DISABLE_SECURITY_WARNINGS=1
exec xvfb-run --auto-servernum --server-args='-screen 0 1280x800x24' \
  dbus-run-session -- sh -c 'openbox & picom --backend xrender & sleep 2; exec node --no-warnings test/live/live.js pictures'
