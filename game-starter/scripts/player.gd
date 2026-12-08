extends CharacterBody2D

@export var move_speed: float = 360.0
@export var jump_velocity: float = -620.0

var touch_left := false
var touch_right := false
var touch_jump := false

const GRAVITY: float = 1500.0

func _ready() -> void:
	add_to_group("player")

func _physics_process(delta: float) -> void:
	if not is_on_floor():
		velocity.y += GRAVITY * delta
	var direction := Input.get_axis("ui_left", "ui_right")
	if touch_left:
		direction -= 1.0
	if touch_right:
		direction += 1.0
	direction = clampf(direction, -1.0, 1.0)
	velocity.x = direction * move_speed
	if (Input.is_action_just_pressed("ui_accept") or touch_jump) and is_on_floor():
		velocity.y = jump_velocity
	move_and_slide()

func _draw() -> void:
	draw_circle(Vector2.ZERO, 22.0, Color("#45b8ff"))
	draw_circle(Vector2(-6, -5), 4.0, Color.WHITE)
	draw_circle(Vector2(7, -5), 4.0, Color.WHITE)
	draw_arc(Vector2(0, 2), 10.0, 0.2, 2.9, 16, Color("#073b61"), 2.5)
