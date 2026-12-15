"""Select a temporary HTTP port in the dynamic range for browser tests."""
import secrets
import socket


def browser_port():
    # Assigning port 0 can yield a port the browser blocks (e.g. 6669 on Windows).
    for _ in range(64):
        port = 49152 + secrets.randbelow(16384)
        with socket.socket() as probe:
            try:
                probe.bind(('127.0.0.1', port))
            except OSError:
                continue
            return port
    raise RuntimeError('Cannot allocate a loopback port for the browser fixture')
