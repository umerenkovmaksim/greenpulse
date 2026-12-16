from rest_framework import permissions
from rest_framework.exceptions import PermissionDenied
from .models import Membership

ROLES = ["admin", "operator", "observer"]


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


class Member(permissions.BasePermission):
    def has_permission(self, request, view):
        r = resolve(request, request.user)
        return bool(
            r
            and (
                r == "admin"
                or (
                    not getattr(view, "admin_only", False)
                    and (
                        request.method in permissions.SAFE_METHODS
                        or r == "operator"
                        and getattr(view, "operator", False)
                        and getattr(view, "action", None) != "threshold"
                    )
                )
            )
        )
