from rest_framework import permissions
ROLES = ["admin", "operator", "observer"]


def role(user):
    return (
        user.groups.filter(name__in=ROLES).values_list("name", flat=True).first()
        if user.is_authenticated
        else None
    )


class Member(permissions.BasePermission):
    def has_permission(self, request, view):
        r = role(request.user)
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


