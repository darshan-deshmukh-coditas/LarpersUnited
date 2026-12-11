# syntax=docker/dockerfile:1
# M12.T15 fixture: the registry password arrives as a BuildKit secret, never a build arg or env.
FROM busybox:1.37
# Stands in for `npm-login`: read the secret, prove it is there, write nothing of it to the layer.
RUN --mount=type=secret,id=npm,required=true test -s /run/secrets/npm && echo "npm-login ok" > /npm-login.txt
CMD ["cat", "/npm-login.txt"]
