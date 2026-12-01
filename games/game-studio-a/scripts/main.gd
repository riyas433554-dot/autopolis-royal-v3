extends Node3D

const PLAYER_SCRIPT := preload("res://scripts/player.gd")
const ARENA_SIZE := 24.0
const CRYSTAL_GOAL := 5

var player: CharacterBody3D
var hud: Label
var message: Label
var crystals: Array[Area3D] = []
var enemies: Array[Node3D] = []
var score := 0
var health := 3
var ended := false
var victory := false

func _ready() -> void:
    _setup_input()
    _build_world()
    _build_player()
    _build_crystals()
    _build_enemies()
    _build_hud()

func _process(delta: float) -> void:
    if ended:
        if Input.is_action_just_pressed("restart"):
            get_tree().reload_current_scene()
        return
    _move_enemies(delta)
    _refresh_hud()
    if health <= 0:
        ended = true
        message.text = "ARENA LOST\nTap RESTART or press R"
    elif score >= CRYSTAL_GOAL:
        ended = true
        victory = true
        message.text = "ARENA CLEARED!\nAll 5 crystals collected\nTap RESTART or press R"

func _setup_input() -> void:
    _bind_key("move_left", KEY_A)
    _bind_key("move_left", KEY_LEFT)
    _bind_key("move_right", KEY_D)
    _bind_key("move_right", KEY_RIGHT)
    _bind_key("move_forward", KEY_W)
    _bind_key("move_forward", KEY_UP)
    _bind_key("move_back", KEY_S)
    _bind_key("move_back", KEY_DOWN)
    _bind_key("attack", KEY_SPACE)
    _bind_key("attack", KEY_J)
    _bind_key("restart", KEY_R)

func _bind_key(action: String, keycode: Key) -> void:
    if not InputMap.has_action(action):
        InputMap.add_action(action)
    var event := InputEventKey.new()
    event.physical_keycode = keycode
    InputMap.action_add_event(action, event)

func _material(color: Color, metallic: float = 0.0, roughness: float = 0.65) -> StandardMaterial3D:
    var material := StandardMaterial3D.new()
    material.albedo_color = color
    material.metallic = metallic
    material.roughness = roughness
    return material

func _build_world() -> void:
    var ground := StaticBody3D.new()
    ground.name = "ArenaFloor"
    add_child(ground)

    var floor_mesh := MeshInstance3D.new()
    var plane := PlaneMesh.new()
    plane.size = Vector2(ARENA_SIZE, ARENA_SIZE)
    floor_mesh.mesh = plane
    floor_mesh.material_override = _material(Color(0.075, 0.12, 0.19), 0.2)
    ground.add_child(floor_mesh)

    var floor_shape := CollisionShape3D.new()
    var floor_box := BoxShape3D.new()
    floor_box.size = Vector3(ARENA_SIZE, 0.2, ARENA_SIZE)
    floor_shape.shape = floor_box
    floor_shape.position.y = -0.1
    ground.add_child(floor_shape)

    for edge in range(4):
        var wall := StaticBody3D.new()
        wall.name = "ArenaWall%d" % edge
        var wall_mesh := MeshInstance3D.new()
        var box_mesh := BoxMesh.new()
        box_mesh.size = Vector3(ARENA_SIZE, 1.6, 0.4) if edge < 2 else Vector3(0.4, 1.6, ARENA_SIZE)
        wall_mesh.mesh = box_mesh
        wall_mesh.material_override = _material(Color(0.12, 0.28, 0.42), 0.45)
        wall.add_child(wall_mesh)
        var wall_shape := CollisionShape3D.new()
        var wall_box := BoxShape3D.new()
        wall_box.size = box_mesh.size
        wall_shape.shape = wall_box
        wall.add_child(wall_shape)
        if edge == 0:
            wall.position = Vector3(0, 0.8, -ARENA_SIZE / 2)
        elif edge == 1:
            wall.position = Vector3(0, 0.8, ARENA_SIZE / 2)
        elif edge == 2:
            wall.position = Vector3(-ARENA_SIZE / 2, 0.8, 0)
        else:
            wall.position = Vector3(ARENA_SIZE / 2, 0.8, 0)
        add_child(wall)

    var light := DirectionalLight3D.new()
    light.rotation_degrees = Vector3(-55, -25, 0)
    light.light_energy = 1.25
    add_child(light)

    var camera := Camera3D.new()
    camera.position = Vector3(0, 19, 19)
    camera.rotation_degrees = Vector3(-43, 0, 0)
    camera.current = true
    add_child(camera)

func _build_player() -> void:
    player = CharacterBody3D.new()
    player.name = "Player"
    player.position = Vector3(0, 0.95, 0)
    player.set_script(PLAYER_SCRIPT)

    var visual := MeshInstance3D.new()
    var capsule := CapsuleMesh.new()
    capsule.radius = 0.42
    capsule.height = 1.8
    visual.mesh = capsule
    visual.material_override = _material(Color(0.15, 0.82, 1.0), 0.25)
    visual.position.y = 0.9
    player.add_child(visual)

    var shape := CollisionShape3D.new()
    var capsule_shape := CapsuleShape3D.new()
    capsule_shape.radius = 0.42
    capsule_shape.height = 1.8
    shape.shape = capsule_shape
    shape.position.y = 0.9
    player.add_child(shape)
    player.attacked.connect(_on_player_attacked)
    add_child(player)

func _build_crystals() -> void:
    var spots := [Vector3(-7, 0.55, -6), Vector3(7, 0.55, -6), Vector3(-7, 0.55, 6), Vector3(7, 0.55, 6), Vector3(0, 0.55, -9)]
    for index in range(spots.size()):
        var crystal := Area3D.new()
        crystal.name = "Crystal%d" % index
        crystal.position = spots[index]
        var visual := MeshInstance3D.new()
        var sphere := SphereMesh.new()
        sphere.radius = 0.35
        sphere.height = 0.7
        visual.mesh = sphere
        visual.material_override = _material(Color(0.3, 1.0, 0.65), 0.65, 0.25)
        crystal.add_child(visual)
        var shape := CollisionShape3D.new()
        var sphere_shape := SphereShape3D.new()
        sphere_shape.radius = 0.75
        shape.shape = sphere_shape
        crystal.add_child(shape)
        crystal.body_entered.connect(_on_crystal_body_entered.bind(crystal))
        add_child(crystal)
        crystals.append(crystal)

func _build_enemies() -> void:
    for index in range(3):
        var enemy := Node3D.new()
        enemy.name = "Drone%d" % index
        enemy.position = Vector3(-8 + index * 8, 0.65, 0)
        var visual := MeshInstance3D.new()
        var sphere := SphereMesh.new()
        sphere.radius = 0.55
        sphere.height = 1.1
        visual.mesh = sphere
        visual.material_override = _material(Color(1.0, 0.28, 0.32), 0.35)
        enemy.add_child(visual)
        enemy.set_meta("damage_timer", 0.0)
        add_child(enemy)
        enemies.append(enemy)

func _build_hud() -> void:
    var layer := CanvasLayer.new()
    add_child(layer)
    hud = Label.new()
    hud.position = Vector2(24, 18)
    hud.add_theme_font_size_override("font_size", 24)
    hud.add_theme_color_override("font_color", Color(0.85, 0.96, 1.0))
    layer.add_child(hud)
    message = Label.new()
    message.anchor_left = 0.5
    message.anchor_right = 0.5
    message.anchor_top = 0.35
    message.anchor_bottom = 0.35
    message.offset_left = -260
    message.offset_right = 260
    message.offset_top = -60
    message.offset_bottom = 80
    message.horizontal_alignment = HORIZONTAL_ALIGNMENT_CENTER
    message.vertical_alignment = VERTICAL_ALIGNMENT_CENTER
    message.add_theme_font_size_override("font_size", 32)
    message.add_theme_color_override("font_color", Color(1.0, 0.9, 0.45))
    layer.add_child(message)

    _add_touch_button(layer, "◀", "move_left", Vector2(18, -150), Vector2(88, -80), false)
    _add_touch_button(layer, "▶", "move_right", Vector2(158, -150), Vector2(228, -80), false)
    _add_touch_button(layer, "▲", "move_forward", Vector2(88, -220), Vector2(158, -150), false)
    _add_touch_button(layer, "▼", "move_back", Vector2(88, -80), Vector2(158, -10), false)
    _add_touch_button(layer, "HIT", "attack", Vector2(-142, -125), Vector2(-38, -21), true)
    _add_touch_button(layer, "RESTART", "restart", Vector2(-140, -190), Vector2(-38, -130), true)
    _refresh_hud()

func _add_touch_button(layer: CanvasLayer, text_value: String, action: String, top_left: Vector2, bottom_right: Vector2, right_side: bool) -> void:
    var button := Button.new()
    button.text = text_value
    button.custom_minimum_size = bottom_right - top_left
    button.add_theme_font_size_override("font_size", 22)
    button.modulate = Color(0.72, 0.9, 1.0, 0.9)
    if right_side:
        button.anchor_left = 1.0
        button.anchor_right = 1.0
        button.offset_left = top_left.x
        button.offset_right = bottom_right.x
    else:
        button.anchor_left = 0.0
        button.anchor_right = 0.0
        button.offset_left = top_left.x
        button.offset_right = bottom_right.x
    button.anchor_top = 1.0
    button.anchor_bottom = 1.0
    button.offset_top = top_left.y
    button.offset_bottom = bottom_right.y
    button.button_down.connect(func(): Input.action_press(action))
    button.button_up.connect(func(): Input.action_release(action))
    layer.add_child(button)

func _move_enemies(delta: float) -> void:
    for enemy in enemies:
        if not is_instance_valid(enemy):
            continue
        var direction := player.global_position - enemy.global_position
        direction.y = 0.0
        var distance := direction.length()
        if distance > 0.1:
            enemy.position += direction.normalized() * 1.65 * delta
        var timer := float(enemy.get_meta("damage_timer", 0.0)) - delta
        if distance < 1.25 and timer <= 0.0:
            health -= 1
            timer = 1.0
        enemy.set_meta("damage_timer", timer)

func _on_crystal_body_entered(body: Node3D, crystal: Area3D) -> void:
    if body != player or not is_instance_valid(crystal):
        return
    score += 1
    crystals.erase(crystal)
    crystal.queue_free()

func _on_player_attacked() -> void:
    for enemy in enemies:
        if is_instance_valid(enemy) and player.global_position.distance_to(enemy.global_position) < 2.6:
            enemies.erase(enemy)
            enemy.queue_free()
            break

func _refresh_hud() -> void:
    if is_instance_valid(hud):
        hud.text = "CRYSTALS  %d / %d     HP  %d\nWASD / Arrows move   •   Space / J attack" % [score, CRYSTAL_GOAL, health]
