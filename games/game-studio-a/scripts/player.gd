extends CharacterBody3D

signal attacked

@export var speed: float = 6.2
@export var gravity: float = 22.0
var attack_cooldown: float = 0.0

func _physics_process(delta: float) -> void:
    attack_cooldown = maxf(0.0, attack_cooldown - delta)
    var input_vector := Input.get_vector("move_left", "move_right", "move_forward", "move_back")
    var direction := Vector3(input_vector.x, 0.0, input_vector.y)
    if direction.length_squared() > 1.0:
        direction = direction.normalized()

    velocity.x = direction.x * speed
    velocity.z = direction.z * speed
    if not is_on_floor():
        velocity.y -= gravity * delta
    else:
        velocity.y = 0.0

    if direction.length_squared() > 0.01:
        look_at(global_position + direction, Vector3.UP)

    move_and_slide()

    if Input.is_action_just_pressed("attack") and attack_cooldown <= 0.0:
        attack_cooldown = 0.38
        attacked.emit()
