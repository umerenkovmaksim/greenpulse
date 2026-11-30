from django.contrib.auth import authenticate, login, logout
from django.contrib.auth.models import User, Group
from django.middleware.csrf import get_token
from django.views.decorators.csrf import csrf_protect
from django.utils.decorators import method_decorator
from django.db import transaction, IntegrityError
from rest_framework import serializers as sz, permissions, viewsets, mixins
from rest_framework.response import Response
from rest_framework.views import APIView, exception_handler
from rest_framework.exceptions import ValidationError, PermissionDenied
from rest_framework.pagination import PageNumberPagination
from .monitoring import Conflict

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


def errors(exc, context):
    if isinstance(exc, IntegrityError):
        exc = Conflict("Такое значение уже используется")
    res = exception_handler(exc, context)
    if res is None:
        return
    fields = res.data if isinstance(res.data, dict) else {}
    msg = fields.get("detail") or next(iter(fields.values()), res.data)
    if isinstance(msg, list):
        msg = msg[0]
    code = getattr(exc, "default_code", "error")
    if res.status_code == 403 and not context["request"].user.is_authenticated:
        code = "session"
    res.data = {"code": code, "message": str(msg), "fields": fields}
    return res


class Pages(PageNumberPagination):
    page_size = 25


class Base(viewsets.GenericViewSet):
    pagination_class = Pages
    http_method_names = ["get", "post", "patch", "delete", "head", "options"]

    @transaction.atomic
    def dispatch(self, *a, **kw):
        return super().dispatch(*a, **kw)

    def handle_exception(self, exc):
        transaction.set_rollback(True)
        return super().handle_exception(exc)


class Profile(sz.ModelSerializer):
    role = sz.ChoiceField(choices=ROLES)
    password = sz.CharField(
        write_only=True, min_length=8, required=False, trim_whitespace=False
    )

    class Meta:
        model = User
        fields = ["id", "username", "role", "is_active", "password"]

    def to_representation(self, obj):
        obj.role = role(obj)
        return super().to_representation(obj)

    def create(self, data):
        r = data.pop("role")
        if not data.get("password"):
            raise ValidationError({"password": "Укажите пароль"})
        user = User.objects.create_user(**data)
        user.groups.set([Group.objects.get_or_create(name=r)[0]])
        return user

    def update(self, user, data):
        if set(self.initial_data) - {"role", "is_active"}:
            raise ValidationError("Можно менять только роль и активность")
        r = data.get("role", role(user))
        user.is_active = data.get("is_active", user.is_active)
        user.groups.set([Group.objects.get_or_create(name=r)[0]])
        user.save()
        if not User.objects.filter(is_active=True, groups__name="admin").exists():
            raise Conflict("Нужен хотя бы один активный администратор")
        return user


class Users(
    mixins.ListModelMixin,
    mixins.CreateModelMixin,
    mixins.UpdateModelMixin,
    mixins.RetrieveModelMixin,
    Base,
):
    queryset = User.objects.order_by("pk")
    serializer_class = Profile
    admin_only = True

    def partial_update(self, request, *args, **kwargs):
        list(User.objects.select_for_update().order_by("pk"))
        if role(request.user) != "admin":
            raise PermissionDenied()
        return super().partial_update(request, *args, **kwargs)


class Credentials(sz.Serializer):
    username = sz.CharField()
    password = sz.CharField(trim_whitespace=False, write_only=True)


class CSRF(APIView):
    permission_classes = [permissions.AllowAny]
    serializer_class = sz.Serializer

    def get(self, request):
        get_token(request)
        return Response({"ok": True})


@method_decorator(csrf_protect, name="dispatch")
class Login(APIView):
    permission_classes = [permissions.AllowAny]
    serializer_class = Credentials

    def post(self, request):
        form = Credentials(data=request.data)
        form.is_valid(raise_exception=True)
        user = authenticate(request, **form.validated_data)
        if not user or not role(user):
            raise ValidationError("Неверные данные или учётная запись отключена")
        login(request, user)
        return Response(Profile(user).data)


class Logout(APIView):
    permission_classes = [permissions.IsAuthenticated]
    serializer_class = sz.Serializer

    def post(self, request):
        logout(request)
        return Response(status=204)


class Me(APIView):
    serializer_class = Profile

    def get(self, request):
        return Response(Profile(request.user).data)
