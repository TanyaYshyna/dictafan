import logging
import time

from flask import Blueprint, jsonify, request
from flask_jwt_extended import get_jwt_identity, jwt_required

from helpers.db_users import get_user_by_email
from helpers.db_assignments import (
    cancel_plan_user_assignments,
    create_plan_user_for_group,
    get_plan_user_assignment_for_teacher,
    list_group_assignments_for_teacher,
    list_my_plan_user_assignments_for_student,
    list_plan_journal_for_teacher,
    list_teacher_day_summary,
    update_plan_user_assignment_for_teacher,
)


logger = logging.getLogger(__name__)

assignments_bp = Blueprint("assignments", __name__, url_prefix="/api/assignments")


@assignments_bp.route("/teacher/journal", methods=["GET"])
@jwt_required()
def api_teacher_journal():
    current_email = get_jwt_identity()
    user = get_user_by_email(current_email)
    if not user:
        return jsonify({"success": False, "error": "User not found"}), 404

    def _arg(name):
        v = request.args.get(name)
        if v in (None, "", "null", "undefined"):
            return None
        return v

    try:
        items = list_plan_journal_for_teacher(
            user["id"],
            group_id=_arg("group_id"),
            student_user_id=_arg("student_id") or _arg("student_user_id"),
            date_from=_arg("date_from"),
            date_to=_arg("date_to"),
            dictation_id=_arg("dictation_id"),
        )
        return jsonify({"success": True, "assignments": items})
    except Exception as exc:
        logger.error("Ошибка получения журнала планов: %s", exc)
        return jsonify({"success": False, "error": str(exc)}), 500


@assignments_bp.route("/teacher/summary", methods=["GET"])
@jwt_required()
def api_teacher_day_summary():
    current_email = get_jwt_identity()
    user = get_user_by_email(current_email)
    if not user:
        return jsonify({"success": False, "error": "User not found"}), 404

    for_date = request.args.get("date") or request.args.get("for_date")
    if not for_date:
        return jsonify({"success": False, "error": "date is required"}), 400

    def _arg(name):
        v = request.args.get(name)
        if v in (None, "", "null", "undefined"):
            return None
        return v

    try:
        result = list_teacher_day_summary(
            user["id"],
            for_date=for_date,
            group_id=_arg("group_id"),
            student_user_id=_arg("student_id") or _arg("student_user_id"),
        )
        return jsonify({"success": True, **result})
    except PermissionError:
        return jsonify({"success": False, "error": "Forbidden"}), 403
    except ValueError as exc:
        return jsonify({"success": False, "error": str(exc)}), 400
    except Exception as exc:
        logger.error("Ошибка получения сводки на дату: %s", exc)
        return jsonify({"success": False, "error": str(exc)}), 500


@assignments_bp.route("/teacher/group/<int:group_id>", methods=["GET"])
@jwt_required()
def api_teacher_group_assignments(group_id: int):
    current_email = get_jwt_identity()
    user = get_user_by_email(current_email)
    if not user:
        return jsonify({"success": False, "error": "User not found"}), 404

    try:
        items = list_group_assignments_for_teacher(group_id, user["id"], include_archived=False)
        return jsonify({"success": True, "assignments": items})
    except PermissionError:
        return jsonify({"success": False, "error": "Forbidden"}), 403
    except Exception as exc:
        logger.error("Ошибка получения заданий группы %s: %s", group_id, exc)
        return jsonify({"success": False, "error": str(exc)}), 500


@assignments_bp.route("/teacher/create", methods=["POST"])
@jwt_required()
def api_teacher_create_assignment():
    current_email = get_jwt_identity()
    user = get_user_by_email(current_email)
    if not user:
        return jsonify({"success": False, "error": "User not found"}), 404

    data = request.get_json(silent=True) or {}

    group_id = data.get("group_id")
    dictation_id = data.get("dictation_id")
    student_ids = data.get("student_ids") or data.get("students") or []
    assigned_date = data.get("assigned_date") or data.get("date")

    try:
        group_id_int = int(group_id)
        dictation_id_int = int(dictation_id)
    except Exception:
        return jsonify({"success": False, "error": "group_id and dictation_id must be int"}), 400

    if not isinstance(student_ids, list) or not student_ids:
        return jsonify({"success": False, "error": "student_ids must be a non-empty list"}), 400

    try:
        result = create_plan_user_for_group(
            user["id"],
            group_id_int,
            dictation_id_int,
            student_ids,
            assigned_date,
        )
        return jsonify({"success": True, **result})
    except PermissionError:
        return jsonify({"success": False, "error": "Forbidden"}), 403
    except ValueError as exc:
        return jsonify({"success": False, "error": str(exc)}), 400
    except Exception as exc:
        logger.error("Ошибка создания задания: %s", exc)
        return jsonify({"success": False, "error": str(exc)}), 500


@assignments_bp.route("/teacher/cancel", methods=["POST"])
@jwt_required()
def api_teacher_cancel_assignments():
    current_email = get_jwt_identity()
    user = get_user_by_email(current_email)
    if not user:
        return jsonify({"success": False, "error": "User not found"}), 404

    data = request.get_json(silent=True) or {}
    ids = data.get("ids") or data.get("assignment_ids") or []
    if not isinstance(ids, list):
        return jsonify({"success": False, "error": "ids must be list"}), 400

    try:
        ids_int = [int(x) for x in ids]
    except Exception:
        return jsonify({"success": False, "error": "ids must be int list"}), 400

    try:
        cancelled = cancel_plan_user_assignments(ids_int, user["id"])
        return jsonify({"success": True, "cancelled": cancelled})
    except ValueError as exc:
        return jsonify({"success": False, "error": str(exc)}), 400
    except Exception as exc:
        logger.error("Ошибка отмены заданий: %s", exc)
        return jsonify({"success": False, "error": str(exc)}), 500


@assignments_bp.route("/teacher/assignment/<int:assignment_id>", methods=["GET"])
@jwt_required()
def api_teacher_get_assignment(assignment_id: int):
    current_email = get_jwt_identity()
    user = get_user_by_email(current_email)
    if not user:
        return jsonify({"success": False, "error": "User not found"}), 404

    try:
        a = get_plan_user_assignment_for_teacher(assignment_id, user["id"])
        return jsonify({"success": True, "assignment": a})
    except PermissionError:
        return jsonify({"success": False, "error": "Forbidden"}), 403
    except ValueError as exc:
        return jsonify({"success": False, "error": str(exc)}), 400
    except Exception as exc:
        logger.error("Ошибка получения задания %s: %s", assignment_id, exc)
        return jsonify({"success": False, "error": str(exc)}), 500


@assignments_bp.route("/teacher/assignment/<int:assignment_id>", methods=["PUT"])
@jwt_required()
def api_teacher_update_assignment(assignment_id: int):
    current_email = get_jwt_identity()
    user = get_user_by_email(current_email)
    if not user:
        return jsonify({"success": False, "error": "User not found"}), 404

    data = request.get_json(silent=True) or {}
    assigned_date = data.get("assigned_date") or data.get("date")

    if not assigned_date:
        return jsonify({"success": False, "error": "assigned_date is required"}), 400

    try:
        a = update_plan_user_assignment_for_teacher(
            assignment_id,
            user["id"],
            assigned_date=assigned_date,
        )
        return jsonify({"success": True, "assignment": a})
    except PermissionError:
        return jsonify({"success": False, "error": "Forbidden"}), 403
    except ValueError as exc:
        return jsonify({"success": False, "error": str(exc)}), 400
    except Exception as exc:
        logger.error("Ошибка обновления задания %s: %s", assignment_id, exc)
        return jsonify({"success": False, "error": str(exc)}), 500


@assignments_bp.route("/student/my", methods=["GET"])
@jwt_required()
def api_student_my_assignments():
    t0 = time.perf_counter()
    current_email = get_jwt_identity()
    user = get_user_by_email(current_email)
    if not user:
        return jsonify({"success": False, "error": "User not found"}), 404

    for_date = request.args.get("date") or request.args.get("for_date")
    if not for_date:
        return jsonify({"success": False, "error": "date is required"}), 400

    try:
        t_db0 = time.perf_counter()
        items = list_my_plan_user_assignments_for_student(user["id"], for_date=for_date)
        t_db1 = time.perf_counter()
        try:
            logger.info(
                "[student_plan] /api/assignments/student/my user=%s date=%s items=%s db=%.1fms total=%.1fms",
                user.get("id"),
                for_date,
                len(items) if isinstance(items, list) else None,
                (t_db1 - t_db0) * 1000.0,
                (time.perf_counter() - t0) * 1000.0,
            )
        except Exception:
            pass
        return jsonify({"success": True, "assignments": items})
    except ValueError as exc:
        return jsonify({"success": False, "error": str(exc)}), 400
    except Exception as exc:
        logger.error("Ошибка получения заданий ученика: %s", exc)
        return jsonify({"success": False, "error": str(exc)}), 500
