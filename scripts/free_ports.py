"""Imprime el primer par de puertos libres para la API y el frontend.

    python scripts/free_ports.py 8000 5173   ->   8000 5173  (o 8001 5174, ...)

Así dos copias del repo (clones o worktrees) corren `make dev` a la vez sin
configurar nada: la segunda toma el par siguiente.
"""

import socket
import sys


def free(port: int) -> bool:
    with socket.socket() as s:
        # Como uvicorn y Vite: un puerto recién liberado (TIME_WAIT) cuenta como libre.
        s.setsockopt(socket.SOL_SOCKET, socket.SO_REUSEADDR, 1)
        try:
            s.bind(("127.0.0.1", port))
        except OSError:
            return False
        return True


api, web = int(sys.argv[1]), int(sys.argv[2])
for n in range(100):
    if free(api + n) and free(web + n):
        print(api + n, web + n)
        break
else:
    sys.exit(f"No hay puertos libres desde {api} y {web}.")
