#!/usr/bin/env bash
# Installs apt packages on a GitHub Linux runner:
#
#   bash .github/scripts/apt-install.sh <package>...
#
# The runners use Azure's Ubuntu mirror, which sometimes sends only about
# 100 kB/s and holds a job up for 20 minutes. Downloads that take too long are
# stopped and tried again from Ubuntu's own servers. Only downloading has a time
# limit, because stopping an install can leave packages half set up.
set -euo pipefail

limit=${APT_FIRST_LIMIT:-120} # seconds; this normally takes under 40

download() {
	sudo timeout --kill-after=10 "$limit" \
		sh -c 'apt-get update && apt-get install -y --download-only "$@"' sh "$@"
}

for attempt in 1 2 3; do
	if download "$@"; then
		sudo apt-get install -y "$@"
		exit
	fi
	echo "::warning::Package download $attempt of 3 failed or took over ${limit}s."
	limit=120
	# Does nothing where the runner doesn't use Azure's mirror.
	sudo find /etc/apt -type f \( -name '*.list' -o -name '*.sources' -o -name apt-mirrors.txt \) \
		-exec sed -i 's/azure\.archive\.ubuntu\.com/archive.ubuntu.com/g' {} +
done
echo "::error::Couldn't download the Linux packages."
exit 1
