extends CharacterBody2D

signal attacked

@export var run_speed: float = 270.0
@export var jump_velocity: float = -560.0
@export var gravity: float = 1450.0
var attack_cooldown := 0.0

func _physics_process(delta: float) -> void:
    attack_cooldown = maxf(0.0, attack_cooldown - delta)
    var axis := Input.get_action_strength("move_right") - Input.get_action_strength("move_left")
    velocity.x = axis * run_speed

    if not is_on_floor():
        velocity.y += gravity * delta
    elif Input.is_action_just_pressed("jump"):
        velocity.y = jump_velocity

    move_and_slide()

    if Input.is_action_just_pressed("attack") and attack_cooldown <= 0.0:
        attack_cooldown = 0.45
        attacked.emit()
