import os


def numbered(target):
    stem, extension = os.path.splitext(target)
    count = 0
    while os.path.exists(target):
        count += 1
        target = "%s_%d%s" % (stem, count, extension)
    return target


def shown(path):
    """A path relative to the workspace when it is in there; os.path.relpath fails across Windows drives."""
    workspace = os.path.join(os.getcwd(), "")
    return path[len(workspace) :] if path.startswith(workspace) else path
