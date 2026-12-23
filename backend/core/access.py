from rest_framework import permissions
from rest_framework.exceptions import PermissionDenied
from .models import Membership

ROLES = ["observer", "operator", "admin"]
ROLE_LEVEL = {role: level for level, role in enumerate(ROLES)}


def memberships(user):
    return (
        Membership.objects.filter(user=user, enabled=True)
        .select_related("organization")
        .order_by("organization_id")
    )


def resolve(request, user):
    if not user.is_authenticated:
        return None
    ids = memberships(user)
    target = request.headers.get("X-Organization")
    if target:
        if not target.isdecimal() or len(target) > 12:
            raise PermissionDenied("Некорректная организация")
        ids = ids.filter(organization_id=int(target))
    membership = ids.first()
    if membership:
        request.org = membership.organization
        request.actor_role = membership.role
        return membership.role
    return None


def required_role(view, request):
    if request.method in permissions.SAFE_METHODS:
        return getattr(view, "read_role", "observer")
    if getattr(view, "action", None) in getattr(view, "admin_actions", ()):
        return "admin"
    return getattr(view, "write_role", "admin")


class Member(permissions.BasePermission):
    def has_permission(self, request, view):
        role = resolve(request, request.user)
        if not role:
            return False
        return ROLE_LEVEL[role] >= ROLE_LEVEL[required_role(view, request)]
