#!/system/bin/sh
# Sync /sys/kernel/fan/fan_enable with fan_speed_level on RedMagic 7 Pro (NX709J)
[ -d /sys/kernel/fan ] || exit 0

restorecon -R /sys/kernel/fan 2>/dev/null || true
chown system:system /sys/kernel/fan/fan_enable /sys/kernel/fan/fan_speed_count /sys/kernel/fan/fan_speed_level /sys/kernel/fan/fan_speed_pwm 2>/dev/null || true
chmod 0664 /sys/kernel/fan/fan_enable /sys/kernel/fan/fan_speed_count /sys/kernel/fan/fan_speed_level /sys/kernel/fan/fan_speed_pwm 2>/dev/null || true

log -t phh-nubia "nubia-fan-sync started"
while [ -e /sys/kernel/fan/fan_speed_level ] && [ -e /sys/kernel/fan/fan_enable ]; do
    read -r lvl < /sys/kernel/fan/fan_speed_level 2>/dev/null || lvl=0
    read -r en < /sys/kernel/fan/fan_enable 2>/dev/null || en=0
    want=0
    if [ -n "$lvl" ] && [ "$lvl" != "0" ]; then
        want=1
    fi
    if [ "$en" != "$want" ]; then
        echo "$want" > /sys/kernel/fan/fan_enable 2>/dev/null || true
        log -t phh-nubia "synced fan_enable=$want (level=$lvl)"
    fi
    sleep 1
done
