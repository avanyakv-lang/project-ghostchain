"""Fiat–Shamir Schnorr proof of knowledge for a producer-pinned shard witness."""
import hashlib
import secrets

from nacl.bindings import (
    crypto_core_ed25519_add as add,
    crypto_core_ed25519_is_valid_point as valid_point,
    crypto_core_ed25519_scalar_add as scalar_add,
    crypto_core_ed25519_scalar_mul as scalar_mul,
    crypto_core_ed25519_scalar_reduce as reduce,
    crypto_scalarmult_ed25519_base_noclamp as base,
    crypto_scalarmult_ed25519_noclamp as multiply,
)

DOMAIN = b'GHOSTCHAIN_ZK_DAS_v1:'
ORDER = 2**252 + 27742317777372353535851937790883648493


def witness(shard):
    return reduce(hashlib.sha512(DOMAIN + b'witness:' + shard).digest())


def _challenge(context, point, nonce_point):
    return reduce(hashlib.sha512(DOMAIN + b'proof:' + context + point + nonce_point).digest())


def prove(context, secret, point):
    nonce = reduce(secrets.token_bytes(64))
    r = base(nonce)
    response = scalar_add(nonce, scalar_mul(_challenge(context, point, r), secret))
    return r + response


def verify(context, point, proof):
    if len(proof) != 64 or not valid_point(point) or not valid_point(proof[:32]):
        return False
    r, s = proof[:32], proof[32:]
    if int.from_bytes(s, 'little') >= ORDER:
        return False
    try:
        return base(s) == add(r, multiply(_challenge(context, point, r), point))
    except RuntimeError:
        return False
