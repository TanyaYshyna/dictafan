import logging

from flask import Blueprint, jsonify, request
from flask_jwt_extended import get_jwt_identity, jwt_required

from helpers.db_users import get_user_by_email
from helpers.db_memory_curve import (
    get_state,
    list_states_for_user,
    mark_partial_start,
    reset_curve,
    set_max_goal,
    set_not_tracking,
)


logger = logging.getLogger(__name__)

memory_curve_bp = Blueprint('memory_curve', __name__, url_prefix='/api/memory_curve')


def _current_user():
    current_email = get_jwt_identity()
    return get_user_by_email(current_email)


@memory_curve_bp.route('/my', methods=['GET'])
@jwt_required()
def api_memory_curve_my():
    """Список состояний кривой для текущего пользователя."""
    user = _current_user()
    if not user:
        return jsonify({'success': False, 'error': 'User not found'}), 404

    try:
        states = list_states_for_user(int(user['id']))
        return jsonify({'success': True, 'states': states})
    except Exception as exc:
        logger.error('Ошибка получения списка кривой: %s', exc)
        return jsonify({'success': False, 'error': str(exc)}), 500


@memory_curve_bp.route('/<dictation_id>', methods=['GET'])
@jwt_required()
def api_memory_curve_get(dictation_id):
    """Состояние кривой для одной связки user <-> dictation."""
    user = _current_user()
    if not user:
        return jsonify({'success': False, 'error': 'User not found'}), 404

    try:
        state = get_state(int(user['id']), dictation_id)
        return jsonify({'success': True, 'state': state})
    except Exception as exc:
        logger.error('Ошибка получения состояния кривой: %s', exc)
        return jsonify({'success': False, 'error': str(exc)}), 500


@memory_curve_bp.route('/<dictation_id>/toggle', methods=['POST'])
@jwt_required()
def api_memory_curve_toggle(dictation_id):
    """Переключатель контроля запоминания (in_progress <-> paused)."""
    user = _current_user()
    if not user:
        return jsonify({'success': False, 'error': 'User not found'}), 404

    data = request.get_json(silent=True) or {}
    paused = bool(data.get('paused', data.get('not_tracking', False)))

    try:
        state = set_not_tracking(int(user['id']), dictation_id, paused)
        return jsonify({'success': True, 'state': state})
    except Exception as exc:
        logger.error('Ошибка переключения контроля запоминания: %s', exc)
        return jsonify({'success': False, 'error': str(exc)}), 500


@memory_curve_bp.route('/<dictation_id>/max_goal', methods=['POST'])
@jwt_required()
def api_memory_curve_max_goal(dictation_id):
    """Переключатель brain-circuit/brain-off: max_goal goal0 <-> goal4."""
    user = _current_user()
    if not user:
        return jsonify({'success': False, 'error': 'User not found'}), 404

    data = request.get_json(silent=True) or {}
    max_goal = data.get('max_goal')
    if max_goal not in ('goal0', 'goal4'):
        return jsonify({'success': False, 'error': 'max_goal must be goal0 or goal4'}), 400

    try:
        state = set_max_goal(int(user['id']), dictation_id, max_goal)
        return jsonify({'success': True, 'state': state})
    except Exception as exc:
        logger.error('Ошибка переключения max_goal: %s', exc)
        return jsonify({'success': False, 'error': str(exc)}), 500


@memory_curve_bp.route('/<dictation_id>/reset', methods=['POST'])
@jwt_required()
def api_memory_curve_reset(dictation_id):
    """Новый старт кривой (сброс всех целей)."""
    user = _current_user()
    if not user:
        return jsonify({'success': False, 'error': 'User not found'}), 404

    try:
        state = reset_curve(int(user['id']), dictation_id)
        return jsonify({'success': True, 'state': state})
    except Exception as exc:
        logger.error('Ошибка сброса кривой: %s', exc)
        return jsonify({'success': False, 'error': str(exc)}), 500


@memory_curve_bp.route('/<dictation_id>/partial', methods=['POST'])
@jwt_required()
def api_memory_curve_partial(dictation_id):
    """Старт неполного задания (упражнение/подмножество): перевод кривой в failed."""
    user = _current_user()
    if not user:
        return jsonify({'success': False, 'error': 'User not found'}), 404

    try:
        state = mark_partial_start(int(user['id']), dictation_id)
        return jsonify({'success': True, 'state': state})
    except Exception as exc:
        logger.error('Ошибка пометки неполного задания: %s', exc)
        return jsonify({'success': False, 'error': str(exc)}), 500
