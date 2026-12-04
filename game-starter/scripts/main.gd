extends Node2D

const PLAYER_SCENE := preload("res://scenes/player.tscn")
const COLLECTIBLE_SCENE := preload("res://scenes/collectible.tscn")

var player: CharacterBody2D
var score := 0
var paused := false
var score_label: Label
var pause_button: Button
var pause_overlay: Label

func _ready() -> void:
	_build_world()
	_build_ui()
	_spawn_collectibles()

func _build_world() -> void:
	var floor_body := StaticBody2D.new()
	floor_body.name = "Floor"
	floor_body.position = Vector2(480, 525)
	var floor_shape := CollisionShape2D.new()
	var rectangle := RectangleShape2D.new()
	rectangle.size = Vector2(1200, 42)
	floor_shape.shape = rectangle
	floor_body.add_child(floor_shape)
	add_child(floor_body)

	player = PLAYER_SCENE.instantiate()
	player.name = "Player"
	player.position = Vector2(480, 440)
	add_child(player)

func _spawn_collectibles() -> void:
	for index in range(6):
		var coin := COLLECTIBLE_SCENE.instantiate()
		coin.position = Vector2(150 + index * 132, 350 - (index % 2) * 90)
		coin.collected.connect(_on_collectible_collected)
		add_child(coin)

func _build_ui() -> void:
	var layer := CanvasLayer.new()
	layer.name = "TouchUI"
	add_child(layer)
	var controls := Control.new()
	controls.set_anchors_and_offsets_preset(Control.PRESET_FULL_RECT)
	controls.mouse_filter = Control.MOUSE_FILTER_PASS
	controls.process_mode = Node.PROCESS_MODE_ALWAYS
	layer.add_child(controls)

	score_label = Label.new()
	score_label.position = Vector2(24, 18)
	score_label.add_theme_font_size_override("font_size", 30)
	score_label.text = "SCORE  0"
	controls.add_child(score_label)

	var left := _make_button(controls, "◀", Vector2(24, 420), Vector2(100, 88))
	left.button_down.connect(func(): player.touch_left = true)
	left.button_up.connect(func(): player.touch_left = false)

	var right := _make_button(controls, "▶", Vector2(136, 420), Vector2(100, 88))
	right.button_down.connect(func(): player.touch_right = true)
	right.button_up.connect(func(): player.touch_right = false)

	var jump := _make_button(controls, "JUMP", Vector2(760, 420), Vector2(176, 88))
	jump.button_down.connect(func(): player.touch_jump = true)
	jump.button_up.connect(func(): player.touch_jump = false)

	pause_button = _make_button(controls, "PAUSE", Vector2(760, 20), Vector2(176, 58))
	pause_button.pressed.connect(_toggle_pause)

	var restart := _make_button(controls, "RESTART", Vector2(760, 88), Vector2(176, 58))
	restart.pressed.connect(_restart)

	pause_overlay = Label.new()
	pause_overlay.text = "PAUSED"
	pause_overlay.horizontal_alignment = HORIZONTAL_ALIGNMENT_CENTER
	pause_overlay.vertical_alignment = VERTICAL_ALIGNMENT_CENTER
	pause_overlay.set_anchors_and_offsets_preset(Control.PRESET_CENTER)
	pause_overlay.position = Vector2(-130, -40)
	pause_overlay.size = Vector2(260, 80)
	pause_overlay.add_theme_font_size_override("font_size", 44)
	pause_overlay.visible = false
	controls.add_child(pause_overlay)

func _make_button(parent: Control, caption: String, at: Vector2, button_size: Vector2) -> Button:
	var button := Button.new()
	button.text = caption
	button.position = at
	button.size = button_size
	button.add_theme_font_size_override("font_size", 26)
	parent.add_child(button)
	return button

func _on_collectible_collected() -> void:
	score += 10
	score_label.text = "SCORE  %d" % score

func _toggle_pause() -> void:
	paused = not paused
	get_tree().paused = paused
	pause_button.text = "RESUME" if paused else "PAUSE"
	pause_overlay.visible = paused

func _restart() -> void:
	get_tree().paused = false
	get_tree().reload_current_scene()

func _draw() -> void:
	draw_rect(Rect2(Vector2.ZERO, Vector2(960, 540)), Color("#142b45"))
	for index in range(14):
		var x := float((index * 83) % 960)
		var y := float((index * 47) % 290)
		draw_circle(Vector2(x, y), 2.0, Color("#7392b0"))
	draw_rect(Rect2(Vector2(0, 504), Vector2(960, 36)), Color("#2c5b43"))
