#!/usr/bin/env python3
"""Plays a sound file on an AirPlay speaker, like a HomePod, using pyatv.

Used by homebridge-food-tracker. Run it with the Python inside the plugin's own
Python folder (venv), which has pyatv installed.

  speak.py --list                          show the speakers found on the network
  speak.py --speaker Kitchen --file a.wav  play a file on the "Kitchen" speaker
"""
import argparse
import asyncio
import ipaddress
import json
import sys

import pyatv
from pyatv.const import Protocol


async def scan(loop, speaker, timeout):
    hosts = None
    if speaker:
        try:
            ipaddress.ip_address(speaker)
            hosts = [speaker]
        except ValueError:
            pass
    return await pyatv.scan(loop, timeout=timeout, hosts=hosts)


def can_play(conf):
    return conf.get_service(Protocol.RAOP) is not None


async def list_speakers(loop, timeout):
    found = await scan(loop, None, timeout)
    out = [
        {"name": c.name, "address": str(c.address), "model": c.device_info.model_str}
        for c in found
        if can_play(c)
    ]
    print(json.dumps(sorted(out, key=lambda x: x["name"].lower())))
    return 0


async def play(loop, speaker, path, volume, timeout):
    found = [c for c in await scan(loop, speaker, timeout) if can_play(c)]
    wanted = speaker.strip().lower()
    match = [c for c in found if c.name.lower() == wanted or str(c.address) == speaker.strip()]
    if not match:
        match = [c for c in found if wanted in c.name.lower()]
    if not match:
        names = ", ".join(sorted(c.name for c in found)) or "none"
        print(f'No speaker called "{speaker}". Speakers found: {names}', file=sys.stderr)
        return 2

    atv = await pyatv.connect(match[0], loop)
    try:
        if volume is not None:
            try:
                await atv.audio.set_volume(float(volume))
            except Exception as err:  # volume is a nice-to-have
                print(f"Couldn't set the volume: {err}", file=sys.stderr)
        await atv.stream.stream_file(path)
    finally:
        tasks = atv.close()
        if tasks:
            await asyncio.gather(*tasks, return_exceptions=True)
    return 0


def main():
    parser = argparse.ArgumentParser()
    parser.add_argument("--list", action="store_true")
    parser.add_argument("--speaker")
    parser.add_argument("--file")
    parser.add_argument("--volume", type=float)
    parser.add_argument("--timeout", type=int, default=5)
    args = parser.parse_args()

    loop = asyncio.new_event_loop()
    asyncio.set_event_loop(loop)
    try:
        if args.list:
            code = loop.run_until_complete(list_speakers(loop, args.timeout))
        elif args.speaker and args.file:
            code = loop.run_until_complete(play(loop, args.speaker, args.file, args.volume, args.timeout))
        else:
            parser.print_help()
            code = 1
    except Exception as err:
        print(f"{type(err).__name__}: {err}", file=sys.stderr)
        code = 1
    finally:
        loop.close()
    sys.exit(code)


if __name__ == "__main__":
    main()
